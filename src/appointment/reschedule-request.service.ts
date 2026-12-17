import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Appointment,
  NotificationType,
  Prisma,
  RescheduleRequestStatus,
} from 'generated/prisma';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { JobDispatch } from 'src/queue/job-dispatch';
import { readSchedulingPolicy } from 'src/scheduling/policy';
import {
  ActionRateLimiter,
  delayRequestBlock,
  expireRescheduleRequests,
  proposalsConflict,
  proposedWindow,
  requestExpiry,
} from 'src/scheduling/reschedule-request';
import { ScheduleService } from 'src/scheduling/schedule.service';
import { parseInstant } from 'src/scheduling/time-zone';

const requestInclude = {
  appointment: {
    select: {
      id: true,
      serviceName: true,
      price: true,
      durationMinutes: true,
      currency: true,
      bufferMinutes: true,
      status: true,
      portfolioImageId: true,
      startAt: true,
      endAt: true,
    },
  },
  client: { select: { username: true, email: true } },
  technician: { select: { username: true } },
} satisfies Prisma.AppointmentRescheduleRequestInclude;

type RequestRecord = Prisma.AppointmentRescheduleRequestGetPayload<{
  include: typeof requestInclude;
}>;

export type RescheduleActor = {
  id: string;
  role: 'CLIENT' | 'NAIL_TECH' | 'ADMIN';
};

type CreateInput = {
  appointmentIds: string[];
  delayMinutes?: number;
  proposedStartAt?: string;
  reason: string;
  personalizedMessage?: string;
};

@Injectable()
export class RescheduleRequestService {
  private readonly limiter = new ActionRateLimiter();

  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ScheduleService,
    private readonly notifications: NotificationService,
    private readonly jobs: JobDispatch,
  ) {}

  async preview(actor: RescheduleActor, delayMinutes: number) {
    this.assertTechnician(actor);
    if (!Number.isInteger(delayMinutes) || delayMinutes === 0) {
      throw new BadRequestException('Choose a delay in whole minutes');
    }
    await this.expireAndNotify();
    const visits = await this.prisma.appointment.findMany({
      where: {
        techId: actor.id,
        status: 'CONFIRMED',
        startAt: { gt: new Date() },
      },
      include: { client: { select: { username: true } } },
      orderBy: { startAt: 'asc' },
    });
    const appointments: Array<{
      appointmentId: string;
      clientId: string;
      clientUsername: string;
      serviceName: string;
      price: number;
      durationMinutes: number;
      originalStartAt: Date;
      originalEndAt: Date;
      proposedStartAt: Date | null;
      proposedEndAt: Date | null;
      available: boolean;
      unavailableReason: string | null;
    }> = [];
    for (const visit of visits) {
      let proposed: { start: Date; end: Date; delayMinutes: number };
      try {
        proposed = proposedWindow(visit.startAt, visit.durationMinutes, {
          delayMinutes,
        });
      } catch (error: unknown) {
        appointments.push(
          unavailablePreview(visit, delayMinutes, messageOf(error)),
        );
        continue;
      }
      const block = await this.availabilityMessage(
        this.prisma,
        visit,
        proposed.start,
        proposed.end,
      );
      appointments.push({
        appointmentId: visit.id,
        clientId: visit.clientId,
        clientUsername: visit.client.username,
        serviceName: visit.serviceName,
        price: visit.price,
        durationMinutes: visit.durationMinutes,
        originalStartAt: visit.startAt,
        originalEndAt: visit.endAt,
        proposedStartAt: proposed.start,
        proposedEndAt: proposed.end,
        available: block === null,
        unavailableReason: block,
      });
    }
    return { delayMinutes, appointments };
  }

  async list(actor: RescheduleActor, status?: string) {
    await this.expireAndNotify();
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
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(
    actor: RescheduleActor,
    input: CreateInput,
  ): Promise<RequestRecord[]> {
    this.assertTechnician(actor);
    this.consumeRate(actor.id);
    const ids = [...new Set(input.appointmentIds)];
    if (ids.length === 0)
      throw new BadRequestException('Select at least one appointment');
    if (ids.length !== input.appointmentIds.length) {
      throw new BadRequestException('Each appointment can be selected once');
    }
    if (ids.length > 1 && input.proposedStartAt) {
      throw new BadRequestException(
        'A new date applies to one appointment. Use a delay for several clients.',
      );
    }
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('A reason is required');
    const message = input.personalizedMessage?.trim() || null;
    const proposedStart = input.proposedStartAt
      ? parseProposed(input.proposedStartAt)
      : undefined;
    await this.expireAndNotify();

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await this.schedule.lockTechnician(tx, actor.id);
        const windows: Array<{
          visit: Appointment;
          window: ReturnType<typeof proposedWindow>;
        }> = [];
        for (const id of ids) {
          const visit = await tx.appointment.findUnique({ where: { id } });
          if (!visit) throw new NotFoundException('Appointment not found');
          this.assertCanPropose(actor, visit);
          const window = safeWindow(visit, input.delayMinutes, proposedStart);
          if (window.start.getTime() <= Date.now()) {
            throw new BadRequestException('The proposed time is in the past');
          }
          windows.push({ visit, window });
        }
        for (let index = 0; index < windows.length; index += 1) {
          for (let other = index + 1; other < windows.length; other += 1) {
            const left = windows[index];
            const right = windows[other];
            if (
              proposalsConflict(
                left.window.start,
                left.window.end,
                left.visit.bufferMinutes,
                right.window.start,
                right.window.end,
                right.visit.bufferMinutes,
              )
            ) {
              throw new ConflictException('These proposed times overlap');
            }
          }
        }
        const rows: RequestRecord[] = [];
        for (const item of windows) {
          await this.assertProposalFree(
            tx,
            item.visit,
            item.window.start,
            item.window.end,
          );
          const pending = await tx.appointmentRescheduleRequest.findFirst({
            where: {
              appointmentId: item.visit.id,
              status: RescheduleRequestStatus.PENDING,
            },
          });
          if (pending) {
            throw new ConflictException(
              'A reschedule request is already waiting for this client',
            );
          }
          const now = new Date();
          const row = await tx.appointmentRescheduleRequest.create({
            data: {
              appointmentId: item.visit.id,
              technicianId: actor.id,
              clientId: item.visit.clientId,
              originalStartAt: item.visit.startAt,
              originalEndAt: item.visit.endAt,
              proposedStartAt: item.window.start,
              proposedEndAt: item.window.end,
              delayMinutes: item.window.delayMinutes,
              reason,
              personalizedMessage: message,
              status: RescheduleRequestStatus.PENDING,
              expiresAt: requestExpiry(
                now,
                item.visit.startAt,
                readSchedulingPolicy().rescheduleRequestHours,
              ),
            },
            include: requestInclude,
          });
          await this.audit(
            tx,
            actor.id,
            'reschedule_request.created',
            row.id,
            row.clientId,
            {
              appointmentId: row.appointmentId,
              proposedStartAt: row.proposedStartAt.toISOString(),
              delayMinutes: String(row.delayMinutes),
            },
          );
          rows.push(row);
        }
        return rows;
      });
      for (const row of created) {
        await this.tell(
          row.clientId,
          NotificationType.APPOINTMENT_RESCHEDULE_REQUESTED,
          'Your technician asked to move this visit',
          row.personalizedMessage || row.reason,
          row,
        );
      }
      return created;
    } catch (error: unknown) {
      if (isUniqueConflict(error)) {
        throw new ConflictException(
          'A reschedule request is already waiting for this client',
        );
      }
      throw error;
    }
  }

  async accept(actor: RescheduleActor, id: string): Promise<RequestRecord> {
    if (actor.role !== 'CLIENT') {
      throw new ForbiddenException('Only the client can accept a new time');
    }
    await this.expireAndNotify();
    const current = await this.require(id);
    this.assertClient(actor, current);
    if (current.status !== RescheduleRequestStatus.PENDING) {
      throw new ConflictException('This request was already answered');
    }
    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        await this.schedule.lockTechnician(tx, current.technicianId);
        const claimed = await tx.appointmentRescheduleRequest.updateMany({
          where: {
            id,
            status: RescheduleRequestStatus.PENDING,
            expiresAt: { gt: new Date() },
          },
          data: {
            status: RescheduleRequestStatus.ACCEPTED,
            respondedAt: new Date(),
          },
        });
        if (claimed.count !== 1) {
          throw new ConflictException('This request was already answered');
        }
        const visit = await tx.appointment.findUnique({
          where: { id: current.appointmentId },
        });
        if (!visit || visit.status !== 'CONFIRMED') {
          throw new ConflictException(
            'The original appointment can no longer be moved',
          );
        }
        await this.assertProposalFree(
          tx,
          visit,
          current.proposedStartAt,
          current.proposedEndAt,
        );
        await tx.appointment.update({
          where: { id: visit.id },
          data: {
            startAt: current.proposedStartAt,
            endAt: current.proposedEndAt,
          },
        });
        await tx.appointmentRescheduleRequest.updateMany({
          where: {
            appointmentId: visit.id,
            status: RescheduleRequestStatus.PENDING,
            id: { not: id },
          },
          data: {
            status: RescheduleRequestStatus.SUPERSEDED,
            respondedAt: new Date(),
          },
        });
        await this.audit(
          tx,
          actor.id,
          'reschedule_request.accepted',
          id,
          visit.clientId,
          {
            appointmentId: visit.id,
            originalStartAt: current.originalStartAt.toISOString(),
            proposedStartAt: current.proposedStartAt.toISOString(),
          },
        );
        return tx.appointmentRescheduleRequest.findUniqueOrThrow({
          where: { id },
          include: requestInclude,
        });
      });
      await this.jobs.cancelAppointmentJobs(
        current.appointmentId,
        current.originalStartAt,
      );
      await this.jobs.scheduleAppointment(
        current.appointmentId,
        current.proposedStartAt,
      );
      await this.tell(
        saved.technicianId,
        NotificationType.APPOINTMENT_RESCHEDULE_ACCEPTED,
        'The client accepted the new time',
        'The visit moved to the time you proposed. The booked price is unchanged.',
        saved,
      );
      return saved;
    } catch (error: unknown) {
      if (isUnavailable(error) || isExclusionViolation(error)) {
        await this.audit(
          this.prisma,
          actor.id,
          'reschedule_request.unavailable',
          id,
          current.clientId,
          { appointmentId: current.appointmentId },
        );
        await this.tell(
          current.clientId,
          NotificationType.APPOINTMENT_RESCHEDULE_UNAVAILABLE,
          'That time is no longer available',
          'Your original appointment is unchanged.',
          current,
        );
        await this.tell(
          current.technicianId,
          NotificationType.APPOINTMENT_RESCHEDULE_UNAVAILABLE,
          'The proposed time is no longer available',
          'The original appointment is unchanged.',
          current,
        );
        throw new ConflictException(
          'That time is no longer available. The original appointment is unchanged.',
        );
      }
      throw error;
    }
  }

  async decline(actor: RescheduleActor, id: string): Promise<RequestRecord> {
    if (actor.role !== 'CLIENT') {
      throw new ForbiddenException('Only the client can decline a new time');
    }
    await this.expireAndNotify();
    const current = await this.require(id);
    this.assertClient(actor, current);
    const saved = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.appointmentRescheduleRequest.updateMany({
        where: { id, status: RescheduleRequestStatus.PENDING },
        data: {
          status: RescheduleRequestStatus.DECLINED,
          respondedAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException('This request was already answered');
      }
      await this.audit(
        tx,
        actor.id,
        'reschedule_request.declined',
        id,
        current.clientId,
        {
          appointmentId: current.appointmentId,
        },
      );
      return tx.appointmentRescheduleRequest.findUniqueOrThrow({
        where: { id },
        include: requestInclude,
      });
    });
    await this.tell(
      saved.technicianId,
      NotificationType.APPOINTMENT_RESCHEDULE_DECLINED,
      'The client kept the original time',
      'The confirmed appointment did not move.',
      saved,
    );
    return saved;
  }

  async withdraw(actor: RescheduleActor, id: string): Promise<RequestRecord> {
    this.assertTechnician(actor);
    await this.expireAndNotify();
    const current = await this.require(id);
    if (current.technicianId !== actor.id) {
      throw new ForbiddenException(
        'You do not have permission for this request',
      );
    }
    const saved = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.appointmentRescheduleRequest.updateMany({
        where: { id, status: RescheduleRequestStatus.PENDING },
        data: {
          status: RescheduleRequestStatus.WITHDRAWN,
          respondedAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException('This request was already answered');
      }
      await this.audit(
        tx,
        actor.id,
        'reschedule_request.withdrawn',
        id,
        current.clientId,
        {
          appointmentId: current.appointmentId,
        },
      );
      return tx.appointmentRescheduleRequest.findUniqueOrThrow({
        where: { id },
        include: requestInclude,
      });
    });
    await this.tell(
      saved.clientId,
      NotificationType.APPOINTMENT_RESCHEDULE_WITHDRAWN,
      'Your technician withdrew the time change',
      'Your original appointment is unchanged.',
      saved,
    );
    return saved;
  }

  private assertCanPropose(actor: RescheduleActor, visit: Appointment): void {
    if (visit.techId !== actor.id) {
      throw new ForbiddenException(
        'You do not have permission for this appointment',
      );
    }
    const block = delayRequestBlock(visit.status, visit.startAt, new Date());
    if (block) throw new BadRequestException(block);
  }

  private async assertProposalFree(
    db: PrismaService | Prisma.TransactionClient,
    visit: Appointment,
    start: Date,
    end: Date,
  ): Promise<void> {
    await this.schedule.assertBookable(db, {
      techUserId: visit.techId,
      start,
      end,
      bufferMinutes: visit.bufferMinutes,
      ignoreAppointmentId: visit.id,
    });
    const pending = await db.appointmentRescheduleRequest.findMany({
      where: {
        technicianId: visit.techId,
        status: RescheduleRequestStatus.PENDING,
        appointmentId: { not: visit.id },
      },
      include: { appointment: { select: { bufferMinutes: true } } },
    });
    const overlap = pending.some((row) =>
      proposalsConflict(
        start,
        end,
        visit.bufferMinutes,
        row.proposedStartAt,
        row.proposedEndAt,
        row.appointment.bufferMinutes,
      ),
    );
    if (overlap) {
      throw new ConflictException(
        'This time is already offered to another client',
      );
    }
  }

  private async availabilityMessage(
    db: PrismaService,
    visit: Appointment,
    start: Date,
    end: Date,
  ): Promise<string | null> {
    try {
      await this.assertProposalFree(db, visit, start, end);
      return null;
    } catch (error: unknown) {
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException
      ) {
        return messageOf(error);
      }
      throw error;
    }
  }

  private async expireAndNotify(): Promise<void> {
    const rows = await expireRescheduleRequests(this.prisma);
    for (const row of rows) {
      await this.audit(
        this.prisma,
        row.technicianId,
        'reschedule_request.expired',
        row.id,
        row.clientId,
        { appointmentId: row.appointmentId },
      );
      const notice = {
        id: row.id,
        appointmentId: row.appointmentId,
        clientId: row.clientId,
        technicianId: row.technicianId,
      };
      await this.tell(
        row.clientId,
        NotificationType.APPOINTMENT_RESCHEDULE_EXPIRED,
        'The time-change request expired',
        'Your original appointment is unchanged.',
        notice,
      );
      await this.tell(
        row.technicianId,
        NotificationType.APPOINTMENT_RESCHEDULE_EXPIRED,
        'The client did not answer in time',
        'The original appointment is unchanged.',
        notice,
      );
    }
  }

  private async require(id: string): Promise<RequestRecord> {
    const row = await this.prisma.appointmentRescheduleRequest.findUnique({
      where: { id },
      include: requestInclude,
    });
    if (!row) throw new NotFoundException('Reschedule request not found');
    return row;
  }

  private assertTechnician(actor: RescheduleActor): void {
    if (actor.role !== 'NAIL_TECH') {
      throw new ForbiddenException(
        'Only the assigned technician can propose a new time',
      );
    }
  }

  private assertClient(
    actor: RescheduleActor,
    row: { clientId: string },
  ): void {
    if (row.clientId !== actor.id) {
      throw new ForbiddenException('Only the appointment client can respond');
    }
  }

  private consumeRate(actorId: string): void {
    const parsed = Number(process.env.RESCHEDULE_REQUEST_MAX ?? '20');
    const max = Number.isInteger(parsed) && parsed > 0 ? parsed : 20;
    if (!this.limiter.consume(actorId, max, 15 * 60_000)) {
      throw new HttpException('Too many requests', 429);
    }
  }

  private async tell(
    userId: string,
    type: NotificationType,
    title: string,
    body: string,
    request: { id: string; appointmentId: string },
  ): Promise<void> {
    const details: Prisma.InputJsonObject = {
      requestId: request.id,
      appointmentId: request.appointmentId,
    };
    try {
      await this.notifications.createNotification(userId, type, {
        title,
        body,
        details,
      });
    } catch (error: unknown) {
      await this.prisma.notificationOutbox.create({
        data: {
          dedupeKey: `notice:${type}:${request.id}:${userId}`,
          queue: 'notification',
          jobName: 'createNotification',
          payload: { userId, type, title, body },
          runAt: new Date(),
          lastError: messageOf(error),
        },
      });
    }
    for (const channel of ['email', 'sms', 'push'] as const) {
      await this.prisma.notificationOutbox.create({
        data: {
          dedupeKey: `external:${channel}:${type}:${request.id}:${userId}`,
          queue: 'external-delivery',
          jobName: 'prepare',
          payload: {
            channel,
            userId,
            type,
            title,
            body,
            requestId: request.id,
            appointmentId: request.appointmentId,
          },
          runAt: new Date(),
        },
      });
    }
  }

  private async audit(
    db: PrismaService | Prisma.TransactionClient,
    actorId: string,
    action: string,
    targetId: string,
    targetUserId: string,
    metadata: Record<string, string>,
  ): Promise<void> {
    const actor = await db.user.findUnique({
      where: { id: actorId },
      select: { username: true },
    });
    const target = await db.user.findUnique({
      where: { id: targetUserId },
      select: { username: true },
    });
    await db.adminAuditLog.create({
      data: {
        actorId,
        recordedActorId: actorId,
        actorUsername: actor?.username ?? '',
        actorName: actor?.username ?? '',
        action,
        targetType: 'AppointmentRescheduleRequest',
        targetId,
        targetUserId,
        targetUsername: target?.username ?? null,
        metadata,
      },
    });
  }
}

function unavailablePreview(
  visit: Appointment & { client: { username: string } },
  delayMinutes: number,
  reason: string,
) {
  return {
    appointmentId: visit.id,
    clientId: visit.clientId,
    clientUsername: visit.client.username,
    serviceName: visit.serviceName,
    price: visit.price,
    durationMinutes: visit.durationMinutes,
    originalStartAt: visit.startAt,
    originalEndAt: visit.endAt,
    proposedStartAt: null,
    proposedEndAt: null,
    available: false,
    unavailableReason: reason,
    delayMinutes,
  };
}

function safeWindow(
  visit: Appointment,
  delayMinutes: number | undefined,
  proposedStart: Date | undefined,
) {
  try {
    return proposedWindow(visit.startAt, visit.durationMinutes, {
      delayMinutes,
      proposedStartAt: proposedStart,
    });
  } catch (error: unknown) {
    throw new BadRequestException(messageOf(error));
  }
}

function parseProposed(value: string): Date {
  try {
    return parseInstant(value);
  } catch {
    throw new BadRequestException('Invalid proposed time');
  }
}

function isStatus(value: string): value is RescheduleRequestStatus {
  return Object.values(RescheduleRequestStatus).includes(
    value as RescheduleRequestStatus,
  );
}

function isUnavailable(error: unknown): boolean {
  return error instanceof BadRequestException ||
    error instanceof ConflictException
    ? messageOf(error) === 'This time is already booked' ||
        messageOf(error) === 'This time is already offered to another client' ||
        messageOf(error) === 'The technician is not available on this date' ||
        messageOf(error) === 'Appointment times outside working hours'
    : false;
}

function isUniqueConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: string }).code === 'P2002'
  );
}

function isExclusionViolation(error: unknown): boolean {
  return (
    errorText(error, 0).includes('23P01') ||
    errorText(error, 0).includes('Appointment_no_overlap')
  );
}

function errorText(error: unknown, depth: number): string {
  if (depth > 4 || typeof error !== 'object' || error === null) return '';
  const record = error as {
    message?: unknown;
    meta?: unknown;
    cause?: unknown;
  };
  const message =
    typeof record.message === 'string'
      ? record.message
      : record.message instanceof Error
        ? record.message.message
        : '';
  return `${message} ${JSON.stringify(record.meta ?? '')} ${errorText(record.cause, depth + 1)}`;
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'The request could not be saved';
}
