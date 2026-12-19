import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { addMinutes } from 'date-fns';
import {
  Appointment,
  AppointmentStatus,
  NotificationType,
  Prisma,
  RescheduleRequestStatus,
} from 'generated/prisma';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { JobDispatch } from 'src/queue/job-dispatch';
import { readSchedulingPolicy } from 'src/scheduling/policy';
import { parseInstant } from 'src/scheduling/time-zone';
import { ScheduleService } from 'src/scheduling/schedule.service';
import {
  CreateRescheduleRequestsDto,
  PreviewRescheduleDto,
} from './dto/reschedule-request.dto';
import {
  hasAcknowledgedDelay,
  publishExpiredRequests,
  stageExternalNotice,
} from './expire-requests';
import {
  acceptanceBlock,
  assertDelayMinutes,
  changeBlock,
  clock,
  delayBetween,
  proposedStartHasPassed,
  requestExpiry,
  sameWindow,
  shiftByMinutes,
  shouldReleaseOriginalJobs,
  windowsConflict,
} from './request-rules';

export type RescheduleActor = {
  id: string;
  role: 'CLIENT' | 'NAIL_TECH' | 'ADMIN';
};

type LoadedAppointment = Appointment & { checkins: { id: string }[] };

type Draft = {
  appointment: LoadedAppointment;
  proposedStartAt: Date;
  proposedEndAt: Date;
  delayMinutes: number;
  reason: string;
  personalizedMessage: string;
};

type StoredRequest = Prisma.AppointmentRescheduleRequestGetPayload<{
  select: typeof requestSelect;
}>;

const requestSelect = {
  id: true,
  appointmentId: true,
  technicianId: true,
  clientId: true,
  originalStartAt: true,
  originalEndAt: true,
  proposedStartAt: true,
  proposedEndAt: true,
  delayMinutes: true,
  reason: true,
  personalizedMessage: true,
  status: true,
  createdAt: true,
  respondedAt: true,
  expiresAt: true,
} satisfies Prisma.AppointmentRescheduleRequestSelect;

@Injectable()
export class RescheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ScheduleService,
    private readonly notifications: NotificationService,
    private readonly jobs: JobDispatch,
  ) {}

  async preview(actor: RescheduleActor, dto: PreviewRescheduleDto) {
    this.assertTechnician(actor);
    await this.sweep();
    if (dto.delayMinutes !== undefined) assertDelayMinutes(dto.delayMinutes);
    if (dto.delayMinutes !== undefined && dto.proposedStartAt !== undefined) {
      throw new BadRequestException(
        'Preview a delay or one proposed time, not both',
      );
    }
    const now = new Date();
    const appointments = await this.prisma.appointment.findMany({
      where: {
        techId: actor.id,
        ...(dto.appointmentIds?.length
          ? { id: { in: dto.appointmentIds } }
          : { status: AppointmentStatus.CONFIRMED, endAt: { gt: now } }),
      },
      include: {
        checkins: { select: { id: true } },
        client: { select: { username: true } },
      },
      orderBy: { startAt: 'asc' },
    });
    if (
      dto.appointmentIds?.length &&
      appointments.length !== dto.appointmentIds.length
    ) {
      throw new NotFoundException('One or more appointments were not found');
    }
    if (dto.proposedStartAt && appointments.length !== 1) {
      throw new BadRequestException(
        'A specific time can be previewed for one appointment',
      );
    }
    const rows: {
      appointmentId: string;
      clientId: string;
      clientUsername: string;
      serviceName: string;
      price: number;
      durationMinutes: number;
      currency: string;
      originalStartAt: Date;
      originalEndAt: Date;
      proposedStartAt: Date;
      proposedEndAt: Date;
      delayMinutes: number;
      eligible: boolean;
      available: boolean;
      unavailableReason: string | null;
    }[] = [];
    for (const appointment of appointments) {
      const block = changeBlock({
        status: appointment.status,
        startAt: appointment.startAt,
        endAt: appointment.endAt,
        checkedIn: appointment.checkins.length > 0,
        now,
      });
      const proposed = this.proposedFor(
        appointment,
        dto.delayMinutes,
        dto.proposedStartAt,
      );
      let available =
        block === null && proposed.proposedStartAt.getTime() > now.getTime();
      let unavailableReason =
        block ?? (available ? null : 'The proposed time is in the past');
      if (available) {
        try {
          await this.schedule.assertBookable(this.prisma, {
            techUserId: actor.id,
            start: proposed.proposedStartAt,
            end: proposed.proposedEndAt,
            bufferMinutes: appointment.bufferMinutes,
            ignoreAppointmentId: appointment.id,
          });
          const pendingConflict = await this.pendingConflict(
            this.prisma,
            actor.id,
            appointment.id,
            proposed.proposedStartAt,
            proposed.proposedEndAt,
            appointment.bufferMinutes,
          );
          if (pendingConflict) {
            available = false;
            unavailableReason = pendingConflict;
          }
        } catch (error: unknown) {
          available = false;
          unavailableReason =
            error instanceof Error
              ? error.message
              : 'That time is not available';
        }
      }
      rows.push({
        appointmentId: appointment.id,
        clientId: appointment.clientId,
        clientUsername: appointment.client.username,
        serviceName: appointment.serviceName,
        price: appointment.price,
        durationMinutes: appointment.durationMinutes,
        currency: appointment.currency,
        originalStartAt: appointment.startAt,
        originalEndAt: appointment.endAt,
        proposedStartAt: proposed.proposedStartAt,
        proposedEndAt: proposed.proposedEndAt,
        delayMinutes: proposed.delayMinutes,
        eligible: block === null,
        available,
        unavailableReason,
      });
    }
    return { appointments: rows };
  }

  async create(actor: RescheduleActor, dto: CreateRescheduleRequestsDto) {
    this.assertTechnician(actor);
    await this.sweep();
    const drafts = await this.drafts(actor, dto);
    const now = new Date();
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await this.schedule.lockTechnician(tx, actor.id);
        const saved: StoredRequest[] = [];
        for (const draft of drafts) {
          const fresh = await tx.appointment.findUnique({
            where: { id: draft.appointment.id },
            include: { checkins: { select: { id: true } } },
          });
          if (!fresh) throw new NotFoundException('Appointment not found');
          const block = changeBlock({
            status: fresh.status,
            startAt: fresh.startAt,
            endAt: fresh.endAt,
            checkedIn: fresh.checkins.length > 0,
            now,
          });
          if (block) throw new BadRequestException(block);
          if (
            fresh.startAt.getTime() !== draft.appointment.startAt.getTime() ||
            fresh.endAt.getTime() !== draft.appointment.endAt.getTime()
          ) {
            throw new ConflictException('This appointment was already updated');
          }
          const pending = await tx.appointmentRescheduleRequest.findFirst({
            where: {
              appointmentId: fresh.id,
              status: RescheduleRequestStatus.PENDING,
            },
          });
          if (
            pending &&
            sameWindow(
              pending.proposedStartAt,
              pending.proposedEndAt,
              draft.proposedStartAt,
              draft.proposedEndAt,
            )
          ) {
            throw new ConflictException(
              'A request for that time is already pending',
            );
          }
          if (pending) {
            await tx.appointmentRescheduleRequest.update({
              where: { id: pending.id },
              data: {
                status: RescheduleRequestStatus.SUPERSEDED,
                respondedAt: now,
              },
            });
          }
          await this.schedule.assertBookable(tx, {
            techUserId: actor.id,
            start: draft.proposedStartAt,
            end: draft.proposedEndAt,
            bufferMinutes: fresh.bufferMinutes,
            ignoreAppointmentId: fresh.id,
          });
          const conflict = await this.pendingConflict(
            tx,
            actor.id,
            fresh.id,
            draft.proposedStartAt,
            draft.proposedEndAt,
            fresh.bufferMinutes,
          );
          if (conflict) throw new ConflictException(conflict);
          const expiresAt = requestExpiry(
            now,
            draft.proposedStartAt,
            readSchedulingPolicy().rescheduleRequestHours,
          );
          if (expiresAt.getTime() <= now.getTime()) {
            throw new BadRequestException('The proposed time is in the past');
          }
          saved.push(
            await tx.appointmentRescheduleRequest.create({
              data: {
                appointmentId: fresh.id,
                technicianId: actor.id,
                clientId: fresh.clientId,
                originalStartAt: fresh.startAt,
                originalEndAt: fresh.endAt,
                proposedStartAt: draft.proposedStartAt,
                proposedEndAt: draft.proposedEndAt,
                delayMinutes: draft.delayMinutes,
                reason: draft.reason,
                personalizedMessage: draft.personalizedMessage,
                status: RescheduleRequestStatus.PENDING,
                expiresAt,
              },
              select: requestSelect,
            }),
          );
        }
        this.assertBatchDoesNotConflict(
          drafts.map((draft) => ({
            start: draft.proposedStartAt,
            end: draft.proposedEndAt,
            bufferMinutes: draft.appointment.bufferMinutes,
          })),
        );
        return saved;
      });
      for (const row of created) {
        await this.audit(actor, 'RESCHEDULE_REQUESTED', row.id, row.clientId, {
          appointmentId: row.appointmentId,
          proposedStartAt: row.proposedStartAt.toISOString(),
          delayMinutes: row.delayMinutes,
        });
        await this.notify(
          row.clientId,
          NotificationType.APPOINTMENT_RESCHEDULE_REQUESTED,
          'New time proposed',
          row.personalizedMessage || row.reason,
          { requestId: row.id, appointmentId: row.appointmentId },
        );
        await stageExternalNotice(this.prisma, 'reschedule.requested', row);
      }
      return created;
    } catch (error: unknown) {
      if (isOverlap(error)) {
        throw new ConflictException(
          'That proposed time overlaps another pending request',
        );
      }
      throw error;
    }
  }

  async list(actor: RescheduleActor, status?: string) {
    await this.sweep();
    const where: Prisma.AppointmentRescheduleRequestWhereInput = {};
    if (actor.role === 'CLIENT') where.clientId = actor.id;
    else if (actor.role === 'NAIL_TECH') where.technicianId = actor.id;
    if (status) {
      if (!isStatus(status))
        throw new BadRequestException('Invalid request status');
      where.status = status;
    }
    return this.prisma.appointmentRescheduleRequest.findMany({
      where,
      select: {
        ...requestSelect,
        appointment: {
          select: {
            serviceName: true,
            price: true,
            durationMinutes: true,
            currency: true,
            status: true,
            portfolioImageId: true,
            bufferMinutes: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async accept(actor: RescheduleActor, id: string) {
    await this.sweep();
    const outcome = await this.prisma.$transaction(async (tx) => {
      await this.lockRequestTechnician(tx, id);
      const request = await tx.appointmentRescheduleRequest.findUnique({
        where: { id },
      });
      if (!request) throw new NotFoundException('Reschedule request not found');
      this.assertClient(actor, request.clientId);
      if (request.status !== RescheduleRequestStatus.PENDING) {
        throw new ConflictException('This request is no longer pending');
      }
      const now = clock.now();
      if (proposedStartHasPassed(request.proposedStartAt, now)) {
        await this.closePending(tx, id, RescheduleRequestStatus.EXPIRED, now);
        return { kind: 'stale' as const, request, closedAt: now };
      }
      if (request.expiresAt.getTime() <= now.getTime()) {
        await this.closePending(tx, id, RescheduleRequestStatus.EXPIRED, now);
        return { kind: 'expired' as const, request, closedAt: now };
      }
      const appointment = await tx.appointment.findUnique({
        where: { id: request.appointmentId },
        include: { checkins: { select: { id: true } } },
      });
      if (!appointment) throw new NotFoundException('Appointment not found');
      const block = acceptanceBlock({
        status: appointment.status,
        checkedIn: appointment.checkins.length > 0,
        delayMinutes: request.delayMinutes,
        endAt: appointment.endAt,
        now,
      });
      if (block) {
        await this.closePending(
          tx,
          id,
          RescheduleRequestStatus.SUPERSEDED,
          now,
        );
        return {
          kind: 'ineligible' as const,
          request,
          reason: block,
          closedAt: now,
        };
      }
      try {
        await this.schedule.assertBookable(tx, {
          techUserId: appointment.techId,
          start: request.proposedStartAt,
          end: request.proposedEndAt,
          bufferMinutes: appointment.bufferMinutes,
          ignoreAppointmentId: appointment.id,
        });
      } catch (error: unknown) {
        const message =
          error instanceof Error
            ? error.message
            : 'That time is no longer available';
        await this.closePending(
          tx,
          id,
          RescheduleRequestStatus.SUPERSEDED,
          now,
        );
        return {
          kind: 'unavailable' as const,
          request,
          message,
          closedAt: now,
        };
      }
      const moved = await tx.appointment.updateMany({
        where: { id: appointment.id, status: AppointmentStatus.CONFIRMED },
        data: { status: AppointmentStatus.RESCHEDULED },
      });
      if (moved.count !== 1) {
        throw new ConflictException('This appointment was already updated');
      }
      const created = await tx.appointment.create({
        data: {
          clientId: appointment.clientId,
          techId: appointment.techId,
          serviceId: appointment.serviceId,
          technicianServiceId: appointment.technicianServiceId,
          portfolioImageId: appointment.portfolioImageId,
          rescheduledFromId: appointment.id,
          serviceName: appointment.serviceName,
          price: appointment.price,
          durationMinutes: appointment.durationMinutes,
          currency: appointment.currency,
          bufferMinutes: appointment.bufferMinutes,
          startAt: request.proposedStartAt,
          endAt: request.proposedEndAt,
          reason: appointment.reason,
          status: AppointmentStatus.CONFIRMED,
        },
      });
      const images = await tx.storedImage.findMany({
        where: { appointmentId: appointment.id },
        select: { id: true },
      });
      if (images.length > 0) {
        await tx.storedImage.updateMany({
          where: { appointmentId: appointment.id },
          data: { appointmentId: created.id },
        });
      }
      const released = await this.releaseConflictingProposals(
        tx,
        appointment.techId,
        request.id,
        request.proposedStartAt,
        request.proposedEndAt,
        appointment.bufferMinutes,
        now,
      );
      const accepted = await tx.appointmentRescheduleRequest.updateMany({
        where: { id, status: RescheduleRequestStatus.PENDING },
        data: { status: RescheduleRequestStatus.ACCEPTED, respondedAt: now },
      });
      if (accepted.count !== 1) {
        throw new ConflictException('This request was already answered');
      }
      return {
        kind: 'accepted' as const,
        request,
        created,
        imageIds: images.map((image) => image.id),
        released,
      };
    });

    if (outcome.kind === 'accepted') {
      await this.jobs.cancelAppointmentJobs(
        outcome.request.appointmentId,
        outcome.request.originalStartAt,
      );
      await this.jobs.scheduleAppointment(
        outcome.created.id,
        outcome.created.startAt,
      );
      await this.audit(
        actor,
        'RESCHEDULE_ACCEPTED',
        outcome.request.id,
        outcome.request.technicianId,
        {
          appointmentId: outcome.request.appointmentId,
          newAppointmentId: outcome.created.id,
          referenceImageIds: outcome.imageIds,
        },
      );
      await this.notify(
        outcome.request.technicianId,
        NotificationType.APPOINTMENT_RESCHEDULE_ACCEPTED,
        'Client accepted the new time',
        'The appointment has moved to the time you proposed.',
        { requestId: outcome.request.id, appointmentId: outcome.created.id },
      );
      await stageExternalNotice(
        this.prisma,
        'reschedule.accepted',
        outcome.request,
      );
      for (const released of outcome.released) {
        await this.notifyBoth(
          released,
          NotificationType.APPOINTMENT_RESCHEDULE_UNAVAILABLE,
          'Proposed time is no longer available',
          'Another accepted visit now uses that time. The original appointment is unchanged.',
        );
      }
      const saved =
        await this.prisma.appointmentRescheduleRequest.findUniqueOrThrow({
          where: { id: outcome.request.id },
          select: requestSelect,
        });
      return { ...saved, replacementAppointmentId: outcome.created.id };
    }
    if (outcome.kind === 'stale' || outcome.kind === 'expired') {
      await this.releaseOriginalJobs(outcome.request, {
        status: 'EXPIRED',
        respondedAt: outcome.closedAt,
        now: outcome.closedAt,
      });
      await this.notifyBoth(
        outcome.request,
        NotificationType.APPOINTMENT_RESCHEDULE_EXPIRED,
        'Reschedule request expired',
        outcome.kind === 'stale'
          ? 'The proposed time has already passed. The original appointment is unchanged.'
          : 'The original appointment is unchanged.',
      );
      throw new ConflictException(
        outcome.kind === 'stale'
          ? 'The proposed time has already passed. The original appointment is unchanged'
          : 'This request has expired. The original appointment is unchanged',
      );
    }
    if (outcome.kind === 'ineligible') {
      await this.notifyBoth(
        outcome.request,
        NotificationType.APPOINTMENT_RESCHEDULE_UNAVAILABLE,
        'Reschedule request closed',
        outcome.reason,
      );
      throw new ConflictException(outcome.reason);
    }
    await this.releaseOriginalJobs(outcome.request, {
      status: 'SUPERSEDED',
      respondedAt: outcome.closedAt,
      now: outcome.closedAt,
    });
    await this.notifyBoth(
      outcome.request,
      NotificationType.APPOINTMENT_RESCHEDULE_UNAVAILABLE,
      'Proposed time is no longer available',
      'The original appointment is unchanged. A new time can be proposed.',
    );
    await stageExternalNotice(
      this.prisma,
      'reschedule.unavailable',
      outcome.request,
    );
    throw new ConflictException(
      `${outcome.message} The original appointment is unchanged`,
    );
  }

  async decline(actor: RescheduleActor, id: string) {
    await this.sweep();
    const request = await this.requirePending(id);
    this.assertClient(actor, request.clientId);
    const closedAt = new Date();
    const updated = await this.prisma.appointmentRescheduleRequest.updateMany({
      where: { id, status: RescheduleRequestStatus.PENDING },
      data: {
        status: RescheduleRequestStatus.DECLINED,
        respondedAt: closedAt,
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException('This request is no longer pending');
    }
    await this.releaseOriginalJobs(request, {
      status: 'DECLINED',
      respondedAt: closedAt,
      now: closedAt,
    });
    await this.audit(actor, 'RESCHEDULE_DECLINED', id, request.technicianId, {
      appointmentId: request.appointmentId,
    });
    await this.notify(
      request.technicianId,
      NotificationType.APPOINTMENT_RESCHEDULE_DECLINED,
      'Client kept the original time',
      request.reason,
      { requestId: id, appointmentId: request.appointmentId },
    );
    await stageExternalNotice(this.prisma, 'reschedule.declined', request);
    return this.prisma.appointmentRescheduleRequest.findUniqueOrThrow({
      where: { id },
      select: requestSelect,
    });
  }

  async withdraw(actor: RescheduleActor, id: string) {
    await this.sweep();
    const request = await this.requirePending(id);
    if (actor.role !== 'NAIL_TECH' || actor.id !== request.technicianId) {
      throw new ForbiddenException(
        'Only the assigned technician can withdraw this request',
      );
    }
    const closedAt = new Date();
    const updated = await this.prisma.appointmentRescheduleRequest.updateMany({
      where: { id, status: RescheduleRequestStatus.PENDING },
      data: {
        status: RescheduleRequestStatus.WITHDRAWN,
        respondedAt: closedAt,
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException('This request is no longer pending');
    }
    await this.releaseOriginalJobs(request, {
      status: 'WITHDRAWN',
      respondedAt: closedAt,
      now: closedAt,
    });
    await this.audit(actor, 'RESCHEDULE_WITHDRAWN', id, request.clientId, {
      appointmentId: request.appointmentId,
    });
    await this.notify(
      request.clientId,
      NotificationType.APPOINTMENT_RESCHEDULE_WITHDRAWN,
      'Reschedule request withdrawn',
      'Your original appointment is unchanged.',
      { requestId: id, appointmentId: request.appointmentId },
    );
    await stageExternalNotice(this.prisma, 'reschedule.withdrawn', request);
    return this.prisma.appointmentRescheduleRequest.findUniqueOrThrow({
      where: { id },
      select: requestSelect,
    });
  }

  async acknowledgedDelay(appointmentId: string): Promise<boolean> {
    return hasAcknowledgedDelay(this.prisma, appointmentId);
  }

  private async drafts(
    actor: RescheduleActor,
    dto: CreateRescheduleRequestsDto,
  ): Promise<Draft[]> {
    const hasDelay = dto.delayMinutes !== undefined;
    const hasProposals = (dto.proposals?.length ?? 0) > 0;
    if (hasDelay === hasProposals) {
      throw new BadRequestException(
        'Send a delay for selected appointments, or a proposed time for each appointment',
      );
    }
    if (hasDelay && dto.appointmentIds?.length) {
      assertDelayMinutes(dto.delayMinutes!);
    }
    if (hasDelay && !dto.appointmentIds?.length) {
      throw new BadRequestException('Select at least one appointment');
    }
    const specs = hasDelay
      ? dto.appointmentIds!.map((appointmentId) => ({
          appointmentId,
          proposedStartAt: undefined as string | undefined,
          reason: dto.reason,
          personalizedMessage: dto.personalizedMessage,
        }))
      : dto.proposals!.map((proposal) => ({
          appointmentId: proposal.appointmentId,
          proposedStartAt: proposal.proposedStartAt,
          reason: proposal.reason ?? dto.reason,
          personalizedMessage:
            proposal.personalizedMessage ?? dto.personalizedMessage,
        }));
    const ids = specs.map((spec) => spec.appointmentId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Select each appointment once');
    }
    const appointments = await this.prisma.appointment.findMany({
      where: { id: { in: ids } },
      include: { checkins: { select: { id: true } } },
    });
    const byId = new Map(
      appointments.map((appointment) => [appointment.id, appointment]),
    );
    const now = new Date();
    const drafts: Draft[] = [];
    for (const spec of specs) {
      const appointment = byId.get(spec.appointmentId);
      if (!appointment || appointment.techId !== actor.id) {
        throw new NotFoundException('Appointment not found');
      }
      const block = changeBlock({
        status: appointment.status,
        startAt: appointment.startAt,
        endAt: appointment.endAt,
        checkedIn: appointment.checkins.length > 0,
        now,
      });
      if (block) throw new BadRequestException(block);
      if (appointment.durationMinutes < 1) {
        throw new BadRequestException('This appointment has no duration');
      }
      const reason = spec.reason?.trim() ?? '';
      if (reason.length < 1) {
        throw new BadRequestException('Enter a reason for the change');
      }
      const proposed = spec.proposedStartAt
        ? {
            proposedStartAt: parseInstant(spec.proposedStartAt),
            proposedEndAt: addMinutes(
              parseInstant(spec.proposedStartAt),
              appointment.durationMinutes,
            ),
            delayMinutes: delayBetween(
              appointment.startAt,
              parseInstant(spec.proposedStartAt),
            ),
          }
        : {
            ...shiftByMinutes(
              appointment.startAt,
              appointment.endAt,
              dto.delayMinutes!,
            ),
            delayMinutes: dto.delayMinutes!,
          };
      if (proposed.proposedStartAt.getTime() <= now.getTime()) {
        throw new BadRequestException('The proposed time is in the past');
      }
      if (
        sameWindow(
          appointment.startAt,
          appointment.endAt,
          proposed.proposedStartAt,
          proposed.proposedEndAt,
        )
      ) {
        throw new BadRequestException('Choose a different time');
      }
      drafts.push({
        appointment,
        proposedStartAt: proposed.proposedStartAt,
        proposedEndAt: proposed.proposedEndAt,
        delayMinutes: proposed.delayMinutes,
        reason,
        personalizedMessage: spec.personalizedMessage?.trim() ?? '',
      });
    }
    this.assertBatchDoesNotConflict(
      drafts.map((draft) => ({
        start: draft.proposedStartAt,
        end: draft.proposedEndAt,
        bufferMinutes: draft.appointment.bufferMinutes,
      })),
    );
    return drafts;
  }

  private proposedFor(
    appointment: { startAt: Date; endAt: Date; durationMinutes: number },
    delayMinutes?: number,
    proposedStartAt?: string,
  ): { proposedStartAt: Date; proposedEndAt: Date; delayMinutes: number } {
    if (proposedStartAt) {
      const start = parseInstant(proposedStartAt);
      return {
        proposedStartAt: start,
        proposedEndAt: addMinutes(start, appointment.durationMinutes),
        delayMinutes: delayBetween(appointment.startAt, start),
      };
    }
    const delay = delayMinutes ?? 0;
    return {
      ...shiftByMinutes(appointment.startAt, appointment.endAt, delay),
      delayMinutes: delay,
    };
  }

  private assertBatchDoesNotConflict(
    windows: { start: Date; end: Date; bufferMinutes: number }[],
  ): void {
    for (let index = 0; index < windows.length; index += 1) {
      for (let other = index + 1; other < windows.length; other += 1) {
        if (windowsConflict(windows[index], windows[other])) {
          throw new ConflictException(
            'Those proposed times overlap, including the cleaning buffer',
          );
        }
      }
    }
  }

  private async pendingConflict(
    db: PrismaService | Prisma.TransactionClient,
    technicianId: string,
    appointmentId: string,
    start: Date,
    end: Date,
    bufferMinutes: number,
  ): Promise<string | null> {
    const pending = await db.appointmentRescheduleRequest.findMany({
      where: {
        technicianId,
        status: RescheduleRequestStatus.PENDING,
        appointmentId: { not: appointmentId },
      },
      include: { appointment: { select: { bufferMinutes: true } } },
    });
    const conflict = pending.some((row) =>
      windowsConflict(
        { start, end, bufferMinutes },
        {
          start: row.proposedStartAt,
          end: row.proposedEndAt,
          bufferMinutes: row.appointment.bufferMinutes,
        },
      ),
    );
    return conflict
      ? 'That proposed time overlaps another pending request'
      : null;
  }

  private async lockRequestTechnician(
    tx: Prisma.TransactionClient,
    requestId: string,
  ): Promise<void> {
    const request = await tx.appointmentRescheduleRequest.findUnique({
      where: { id: requestId },
      select: { technicianId: true },
    });
    if (!request) throw new NotFoundException('Reschedule request not found');
    await this.schedule.lockTechnician(tx, request.technicianId);
  }

  private async requirePending(id: string) {
    const request = await this.prisma.appointmentRescheduleRequest.findUnique({
      where: { id },
    });
    if (!request) throw new NotFoundException('Reschedule request not found');
    if (request.status !== RescheduleRequestStatus.PENDING) {
      throw new ConflictException('This request is no longer pending');
    }
    if (request.expiresAt.getTime() <= Date.now()) {
      await this.sweep();
      throw new ConflictException(
        'This request has expired. The original appointment is unchanged',
      );
    }
    return request;
  }

  private assertTechnician(actor: RescheduleActor): void {
    if (actor.role !== 'NAIL_TECH') {
      throw new ForbiddenException(
        'Only the assigned technician can propose a new time',
      );
    }
  }

  private assertClient(actor: RescheduleActor, clientId: string): void {
    if (actor.role !== 'CLIENT' || actor.id !== clientId) {
      throw new ForbiddenException(
        'Only the appointment client can answer this request',
      );
    }
  }

  private async releaseConflictingProposals(
    tx: Prisma.TransactionClient,
    technicianId: string,
    requestId: string,
    start: Date,
    end: Date,
    bufferMinutes: number,
    now: Date,
  ): Promise<
    {
      id: string;
      appointmentId: string;
      clientId: string;
      technicianId: string;
    }[]
  > {
    const pending = await tx.appointmentRescheduleRequest.findMany({
      where: {
        technicianId,
        status: RescheduleRequestStatus.PENDING,
        id: { not: requestId },
      },
      include: { appointment: { select: { bufferMinutes: true } } },
    });
    const released: {
      id: string;
      appointmentId: string;
      clientId: string;
      technicianId: string;
    }[] = [];
    for (const row of pending) {
      if (
        !windowsConflict(
          { start, end, bufferMinutes },
          {
            start: row.proposedStartAt,
            end: row.proposedEndAt,
            bufferMinutes: row.appointment.bufferMinutes,
          },
        )
      ) {
        continue;
      }
      const closed = await tx.appointmentRescheduleRequest.updateMany({
        where: { id: row.id, status: RescheduleRequestStatus.PENDING },
        data: {
          status: RescheduleRequestStatus.SUPERSEDED,
          respondedAt: now,
        },
      });
      if (closed.count === 1) {
        released.push({
          id: row.id,
          appointmentId: row.appointmentId,
          clientId: row.clientId,
          technicianId: row.technicianId,
        });
      }
    }
    return released;
  }

  private async closePending(
    tx: Prisma.TransactionClient,
    id: string,
    status: RescheduleRequestStatus,
    now: Date,
  ): Promise<void> {
    const closed = await tx.appointmentRescheduleRequest.updateMany({
      where: { id, status: RescheduleRequestStatus.PENDING },
      data: { status, respondedAt: now },
    });
    if (closed.count !== 1) {
      throw new ConflictException('This request is no longer pending');
    }
  }

  private async releaseOriginalJobs(
    request: {
      appointmentId: string;
      delayMinutes: number;
      createdAt: Date;
      expiresAt: Date;
      originalStartAt: Date;
    },
    closed: { status: string; respondedAt: Date | null; now: Date },
  ): Promise<void> {
    if (
      !shouldReleaseOriginalJobs({
        delayMinutes: request.delayMinutes,
        createdAt: request.createdAt,
        expiresAt: request.expiresAt,
        originalStartAt: request.originalStartAt,
        status: closed.status,
        respondedAt: closed.respondedAt,
        now: closed.now,
      })
    ) {
      return;
    }
    await this.jobs.cancelAppointmentJobs(
      request.appointmentId,
      request.originalStartAt,
    );
  }

  private async sweep(): Promise<void> {
    const expired = await publishExpiredRequests(
      this.prisma,
      this.notifications,
    );
    const processedAt = new Date();
    for (const row of expired) {
      await this.releaseOriginalJobs(row, {
        status: 'EXPIRED',
        respondedAt: processedAt,
        now: processedAt,
      });
    }
  }

  private async notifyBoth(
    request: {
      id: string;
      appointmentId: string;
      clientId: string;
      technicianId: string;
    },
    type: NotificationType,
    title: string,
    body: string,
  ): Promise<void> {
    const payload = {
      requestId: request.id,
      appointmentId: request.appointmentId,
    };
    await this.notify(request.clientId, type, title, body, payload);
    await this.notify(request.technicianId, type, title, body, payload);
  }

  private async notify(
    userId: string,
    type: NotificationType,
    title: string,
    body: string,
    payload: Prisma.InputJsonObject,
  ): Promise<void> {
    try {
      await this.notifications.createNotification(userId, type, {
        title,
        body,
        payload,
      });
    } catch {
      return;
    }
  }

  private async audit(
    actor: RescheduleActor,
    action: string,
    targetId: string,
    targetUserId: string,
    metadata: Prisma.InputJsonObject,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { username: true },
    });
    await this.prisma.adminAuditLog.create({
      data: {
        actorId: actor.id,
        recordedActorId: actor.id,
        actorUsername: user?.username ?? '',
        action,
        targetType: 'AppointmentRescheduleRequest',
        targetId,
        targetUserId,
        metadata,
      },
    });
  }
}

function isStatus(value: string): value is RescheduleRequestStatus {
  return Object.values(RescheduleRequestStatus).includes(
    value as RescheduleRequestStatus,
  );
}

function isOverlap(error: unknown): boolean {
  const text = JSON.stringify(error);
  return (
    text.includes('23P01') ||
    text.includes('RescheduleRequest_no_proposed_overlap')
  );
}
