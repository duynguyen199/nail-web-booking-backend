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
  ImagePurpose,
  NotificationType,
  Prisma,
  RescheduleRequestStatus,
} from 'generated/prisma';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { JobDispatch } from 'src/queue/job-dispatch';
import { qualifiesForPenaltyWaiver } from 'src/reschedule/request-rules';
import { readSchedulingPolicy } from 'src/scheduling/policy';
import {
  visitEligibility,
  type VisitEligibility,
} from 'src/scheduling/visit-eligibility';
import { parseInstant } from 'src/scheduling/time-zone';
import { ScheduleService } from 'src/scheduling/schedule.service';
import { CreateAppointmentDto } from './dto/create-appointment.dto';

const APPOINTMENT_STATUSES = new Set<string>(Object.values(AppointmentStatus));

const TRANSITIONS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  PENDING: [
    AppointmentStatus.CONFIRMED,
    AppointmentStatus.DENIED,
    AppointmentStatus.CANCELLED,
    AppointmentStatus.RESCHEDULED,
  ],
  CONFIRMED: [
    AppointmentStatus.CHECKED_IN,
    AppointmentStatus.CANCELLED,
    AppointmentStatus.NO_SHOW,
    AppointmentStatus.COMPLETED,
    AppointmentStatus.RESCHEDULED,
  ],
  CHECKED_IN: [AppointmentStatus.COMPLETED],
  DENIED: [],
  CANCELLED: [],
  COMPLETED: [],
  NO_SHOW: [],
  RESCHEDULED: [],
};

export type BookingActor = {
  id: string;
  role: 'CLIENT' | 'NAIL_TECH' | 'ADMIN';
};

function isAppointmentStatus(value: string): value is AppointmentStatus {
  return APPOINTMENT_STATUSES.has(value);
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
  return `${readable(record.message)} ${JSON.stringify(record.meta ?? '')} ${errorText(record.cause, depth + 1)}`;
}

@Injectable()
export class AppointmentService {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly schedule: ScheduleService,
    private readonly jobs: JobDispatch,
    private readonly notifications: NotificationService,
  ) {}

  async makeAppointment(
    actor: BookingActor,
    createAppointmentDto: CreateAppointmentDto,
  ): Promise<Appointment> {
    const { clientId, serviceId, techId, startAt, reason, portfolioImageId } =
      createAppointmentDto;
    if (actor.role === 'CLIENT' && actor.id !== clientId) {
      throw new ForbiddenException('You can only book for yourself');
    }
    const client = await this.prismaService.user.findUnique({
      where: { id: clientId },
    });
    if (!client || client.role !== 'CLIENT') {
      throw new ForbiddenException('Invalid or non-client user');
    }
    if (client.accountStatus !== 'ACTIVE') {
      throw new ForbiddenException('Account is not active');
    }
    const start = requiredInstant(startAt);
    if (start.getTime() < Date.now()) {
      throw new BadRequestException('Appointments cannot start in the past');
    }
    const quote = await this.schedule.quote(
      techId,
      serviceId,
      portfolioImageId,
    );
    const end = addMinutes(start, quote.durationMinutes);
    try {
      return await this.prismaService.$transaction(async (tx) => {
        await this.schedule.lockTechnician(tx, quote.techUserId);
        await this.schedule.assertBookable(tx, {
          techUserId: quote.techUserId,
          start,
          end,
          bufferMinutes: quote.bufferMinutes,
        });
        return tx.appointment.create({
          data: {
            clientId,
            techId: quote.techUserId,
            serviceId: quote.serviceId,
            technicianServiceId: quote.technicianServiceId,
            portfolioImageId: quote.portfolioImageId,
            serviceName: quote.serviceName,
            price: quote.price,
            durationMinutes: quote.durationMinutes,
            currency: quote.currency,
            bufferMinutes: quote.bufferMinutes,
            startAt: start,
            endAt: end,
            reason,
            status: AppointmentStatus.PENDING,
          },
        });
      });
    } catch (error: unknown) {
      if (isExclusionViolation(error)) {
        throw new ConflictException('This time is already booked');
      }
      throw error;
    }
  }

  async confirmAppointment(
    actor: BookingActor,
    id: string,
  ): Promise<Appointment> {
    const existing = await this.requireAppointment(id);
    this.assertOwner(actor, existing);
    if (actor.role === 'CLIENT') {
      throw new ForbiddenException(
        'You do not have permission for this action',
      );
    }
    const appointment = await this.decide(
      id,
      AppointmentStatus.PENDING,
      AppointmentStatus.CONFIRMED,
    );
    await this.jobs.scheduleAppointment(appointment.id, appointment.startAt);
    await this.notify(
      appointment.clientId,
      NotificationType.APPOINTMENT_CONFIRMED,
      'Appointment confirmed',
      'Your nail appointment is confirmed.',
      appointment.id,
    );
    return appointment;
  }

  async denyAppointment(
    actor: BookingActor,
    id: string,
    reason: string,
  ): Promise<Appointment> {
    const existing = await this.requireAppointment(id);
    this.assertOwner(actor, existing);
    if (actor.role === 'CLIENT') {
      throw new ForbiddenException(
        'You do not have permission for this action',
      );
    }
    const appointment = await this.decide(
      id,
      AppointmentStatus.PENDING,
      AppointmentStatus.DENIED,
      { reason },
    );
    await this.jobs.cancelAppointmentJobs(existing.id, existing.startAt);
    await this.notify(
      appointment.clientId,
      NotificationType.APPOINTMENT_DENIED,
      'Appointment declined',
      reason,
      appointment.id,
    );
    return appointment;
  }

  async cancelAppointment(
    actor: BookingActor,
    id: string,
    reason?: string,
  ): Promise<Appointment> {
    const existing = await this.requireAppointment(id);
    this.assertOwner(actor, existing);
    this.assertTransition(existing.status, AppointmentStatus.CANCELLED);
    const waived = await this.delayWaivesPenalty(existing.id);
    if (!waived) {
      this.assertNotice(
        actor,
        existing,
        readSchedulingPolicy().cancellationNoticeHours,
        'cancelled',
      );
    }
    const appointment = await this.prismaService.$transaction(async (tx) => {
      const updated = await tx.appointment.updateMany({
        where: { id, status: existing.status },
        data: {
          status: AppointmentStatus.CANCELLED,
          ...(reason === undefined ? {} : { reason }),
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException('This appointment was already updated');
      }
      await this.supersedePending(tx, id);
      return tx.appointment.findUniqueOrThrow({ where: { id } });
    });
    await this.jobs.cancelAppointmentJobs(existing.id, existing.startAt);
    await this.notify(
      appointment.clientId,
      NotificationType.APPOINTMENT_CANCELLED,
      'Appointment cancelled',
      reason ?? 'This appointment was cancelled.',
      appointment.id,
    );
    return appointment;
  }

  async rescheduleAppointment(
    actor: BookingActor,
    id: string,
    startAt: string,
  ): Promise<Appointment> {
    const existing = await this.requireAppointment(id);
    this.assertOwner(actor, existing);
    if (
      existing.status === AppointmentStatus.CONFIRMED &&
      actor.role !== 'CLIENT'
    ) {
      throw new BadRequestException(
        'A confirmed appointment stays in place until the client accepts a reschedule request',
      );
    }
    this.assertTransition(existing.status, AppointmentStatus.RESCHEDULED);
    const waived = await this.delayWaivesPenalty(existing.id);
    if (!waived) {
      this.assertNotice(
        actor,
        existing,
        readSchedulingPolicy().rescheduleNoticeHours,
        'rescheduled',
      );
    }
    const start = requiredInstant(startAt);
    if (start.getTime() < Date.now()) {
      throw new BadRequestException('Appointments cannot start in the past');
    }
    const prior = await this.rescheduleCount(existing.id);
    if (prior >= readSchedulingPolicy().rescheduleLimit) {
      throw new BadRequestException(
        'This appointment cannot be rescheduled again',
      );
    }
    const end = addMinutes(start, existing.durationMinutes);
    try {
      const created = await this.prismaService.$transaction(async (tx) => {
        await this.schedule.lockTechnician(tx, existing.techId);
        const moved = await tx.appointment.updateMany({
          where: {
            id: existing.id,
            status: existing.status,
          },
          data: { status: AppointmentStatus.RESCHEDULED },
        });
        if (moved.count !== 1) {
          throw new ConflictException('This appointment was already updated');
        }
        await this.supersedePending(tx, existing.id);
        await this.schedule.assertBookable(tx, {
          techUserId: existing.techId,
          start,
          end,
          bufferMinutes: existing.bufferMinutes,
          ignoreAppointmentId: existing.id,
        });
        const successor = await tx.appointment.create({
          data: {
            clientId: existing.clientId,
            techId: existing.techId,
            serviceId: existing.serviceId,
            technicianServiceId: existing.technicianServiceId,
            portfolioImageId: existing.portfolioImageId,
            rescheduledFromId: existing.id,
            serviceName: existing.serviceName,
            price: existing.price,
            durationMinutes: existing.durationMinutes,
            currency: existing.currency,
            bufferMinutes: existing.bufferMinutes,
            startAt: start,
            endAt: end,
            reason: existing.reason,
            status: AppointmentStatus.PENDING,
          },
        });
        await tx.storedImage.updateMany({
          where: {
            appointmentId: existing.id,
            purpose: ImagePurpose.APPOINTMENT_REFERENCE,
          },
          data: { appointmentId: successor.id },
        });
        return successor;
      });
      await this.jobs.cancelAppointmentJobs(existing.id, existing.startAt);
      await this.notify(
        created.clientId,
        NotificationType.APPOINTMENT_RESCHEDULED,
        'Appointment rescheduled',
        'A new time is pending confirmation.',
        created.id,
      );
      return created;
    } catch (error: unknown) {
      if (isExclusionViolation(error)) {
        throw new ConflictException('This time is already booked');
      }
      throw error;
    }
  }

  async completeAppointment(
    actor: BookingActor,
    id: string,
  ): Promise<Appointment> {
    const existing = await this.requireAppointment(id);
    this.assertOwner(actor, existing);
    if (actor.role === 'CLIENT') {
      throw new ForbiddenException(
        'You do not have permission for this action',
      );
    }
    this.assertTransition(existing.status, AppointmentStatus.COMPLETED);
    const now = new Date();
    await this.prismaService.$transaction(async (tx) => {
      const updated = await tx.appointment.updateMany({
        where: {
          id,
          status: existing.status,
          startAt: { lte: now },
        },
        data: { status: AppointmentStatus.COMPLETED },
      });
      if (updated.count !== 1) {
        const current = await tx.appointment.findUnique({ where: { id } });
        if (
          current &&
          current.status === existing.status &&
          current.startAt.getTime() > now.getTime()
        ) {
          throw new BadRequestException(
            'An appointment cannot be completed before it starts',
          );
        }
        throw new ConflictException('This appointment was already updated');
      }
      await this.supersedePending(tx, id);
    });
    await this.jobs.cancelAppointmentJobs(existing.id, existing.startAt);
    const appointment = await this.requireAppointment(id);
    return appointment;
  }

  async getAppointments(
    role: 'CLIENT' | 'NAIL_TECH' | 'ADMIN',
    userId: string,
    status?: string,
    from?: string,
    to?: string,
  ) {
    const where: Prisma.AppointmentWhereInput = {};
    if (role === 'CLIENT') where.clientId = userId;
    else if (role === 'NAIL_TECH') where.techId = userId;
    if (status) {
      if (!isAppointmentStatus(status)) {
        throw new BadRequestException('Invalid appointment status');
      }
      where.status = status;
    }
    if (from || to) {
      where.startAt = {};
      if (from) where.startAt.gte = new Date(from);
      if (to) where.startAt.lte = new Date(to);
    }
    const rows = await this.prismaService.appointment.findMany({
      where,
      include: {
        client: { select: { username: true, email: true } },
        tech: {
          select: {
            username: true,
            email: true,
            nailTechProfile: { select: { timeZone: true } },
          },
        },
        service: true,
      },
      orderBy: { startAt: 'asc' },
    });
    const now = new Date();
    const policy = readSchedulingPolicy();
    const waived = await this.waivedAppointmentIds(
      rows.map((row) => row.id),
      now,
    );
    const result: Array<
      Omit<(typeof rows)[number], 'tech'> & {
        tech: { username: string; email: string };
      } & VisitEligibility
    > = [];
    for (const row of rows) {
      const { nailTechProfile, ...tech } = row.tech;
      result.push({
        ...row,
        tech,
        ...visitEligibility({
          status: row.status,
          startAt: row.startAt,
          role,
          now,
          timeZone: nailTechProfile?.timeZone ?? 'UTC',
          policy,
          noticeWaived: waived.has(row.id),
          rescheduleCount: await this.rescheduleCount(row.id),
        }),
      });
    }
    return result;
  }

  async eligibilityFor(
    actor: BookingActor,
    id: string,
  ): Promise<VisitEligibility & { appointmentId: string }> {
    const existing = await this.requireAppointment(id);
    this.assertOwner(actor, existing);
    const profile = await this.prismaService.nailTechProfile.findUnique({
      where: { userId: existing.techId },
      select: { timeZone: true },
    });
    const now = new Date();
    const waived = await this.delayWaivesPenalty(existing.id);
    return {
      appointmentId: existing.id,
      ...visitEligibility({
        status: existing.status,
        startAt: existing.startAt,
        role: actor.role,
        now,
        timeZone: profile?.timeZone ?? 'UTC',
        policy: readSchedulingPolicy(),
        noticeWaived: waived,
        rescheduleCount: await this.rescheduleCount(existing.id),
      }),
    };
  }

  async checkInAppointment(
    actor: BookingActor,
    id: string,
  ): Promise<{ message: string; status: AppointmentStatus }> {
    const existing = await this.requireAppointment(id);
    this.assertOwner(actor, existing);
    if (actor.role === 'NAIL_TECH') {
      throw new ForbiddenException(
        'You do not have permission for this action',
      );
    }
    if (existing.status === AppointmentStatus.CHECKED_IN) {
      throw new ConflictException('This appointment is already checked in');
    }
    this.assertTransition(existing.status, AppointmentStatus.CHECKED_IN);
    const policy = readSchedulingPolicy();
    const now = Date.now();
    const opens =
      existing.startAt.getTime() - policy.checkInEarlyMinutes * 60_000;
    const closes =
      existing.startAt.getTime() + policy.noShowAfterMinutes * 60_000;
    if (now < opens || now > closes) {
      throw new BadRequestException('Check-in is outside the allowed window');
    }
    try {
      await this.prismaService.$transaction(async (tx) => {
        const updated = await tx.appointment.updateMany({
          where: { id, status: AppointmentStatus.CONFIRMED },
          data: { status: AppointmentStatus.CHECKED_IN },
        });
        if (updated.count !== 1) {
          throw new ConflictException('This appointment is already checked in');
        }
        await tx.checkin.create({ data: { appointmentId: id } });
        await this.supersedePending(tx, id);
      });
    } catch (error: unknown) {
      if (isUniqueConflict(error)) {
        throw new ConflictException('This appointment is already checked in');
      }
      throw error;
    }
    await this.jobs.cancelAppointmentJobs(existing.id, existing.startAt);
    await this.notify(
      existing.clientId,
      NotificationType.APPOINTMENT_CHECKED_IN,
      'Checked in',
      'You are checked in for your appointment.',
      existing.id,
    );
    return {
      message: 'Check-in successful!',
      status: AppointmentStatus.CHECKED_IN,
    };
  }

  private async decide(
    id: string,
    from: AppointmentStatus,
    to: AppointmentStatus,
    extra: Prisma.AppointmentUpdateManyMutationInput = {},
  ): Promise<Appointment> {
    return this.prismaService.$transaction(async (tx) => {
      const updated = await tx.appointment.updateMany({
        where: { id, status: from },
        data: { status: to, ...extra },
      });
      if (updated.count !== 1) {
        throw new ConflictException('This appointment was already updated');
      }
      return tx.appointment.findUniqueOrThrow({ where: { id } });
    });
  }

  private async supersedePending(
    tx: Prisma.TransactionClient,
    appointmentId: string,
  ): Promise<void> {
    await tx.appointmentRescheduleRequest.updateMany({
      where: {
        appointmentId,
        status: RescheduleRequestStatus.PENDING,
      },
      data: {
        status: RescheduleRequestStatus.SUPERSEDED,
        respondedAt: new Date(),
      },
    });
  }

  private async requireAppointment(id: string): Promise<Appointment> {
    const appointment = await this.prismaService.appointment.findUnique({
      where: { id },
    });
    if (!appointment) throw new NotFoundException('Appointment not found');
    return appointment;
  }

  private assertOwner(actor: BookingActor, appointment: Appointment): void {
    if (actor.role === 'ADMIN') return;
    if (actor.role === 'CLIENT' && appointment.clientId === actor.id) return;
    if (actor.role === 'NAIL_TECH' && appointment.techId === actor.id) return;
    throw new ForbiddenException(
      'You do not have permission for this appointment',
    );
  }

  private assertTransition(
    from: AppointmentStatus,
    to: AppointmentStatus,
  ): void {
    if (!TRANSITIONS[from].includes(to)) {
      throw new BadRequestException(
        `Cannot change an appointment from ${from} to ${to}`,
      );
    }
  }

  private assertNotice(
    actor: BookingActor,
    appointment: Appointment,
    hours: number,
    verb: string,
  ): void {
    if (
      actor.role !== 'CLIENT' ||
      appointment.status !== AppointmentStatus.CONFIRMED
    ) {
      return;
    }
    const latest = appointment.startAt.getTime() - hours * 3_600_000;
    if (Date.now() > latest) {
      throw new BadRequestException(
        `Confirmed appointments must be ${verb} at least ${hours} hours before they start`,
      );
    }
  }

  private async delayWaivesPenalty(appointmentId: string): Promise<boolean> {
    const pending =
      await this.prismaService.appointmentRescheduleRequest.findFirst({
        where: {
          appointmentId,
          status: RescheduleRequestStatus.PENDING,
          expiresAt: { gt: new Date() },
        },
        select: { delayMinutes: true },
      });
    if (!pending) return false;
    return qualifiesForPenaltyWaiver(
      pending.delayMinutes,
      readSchedulingPolicy().delayWaiverMinutes,
    );
  }

  private async rescheduleCount(appointmentId: string): Promise<number> {
    let count = 0;
    let cursor: string | null = appointmentId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const row: { rescheduledFromId: string | null } | null =
        await this.prismaService.appointment.findUnique({
          where: { id: cursor },
          select: { rescheduledFromId: true },
        });
      if (!row?.rescheduledFromId) break;
      count += 1;
      cursor = row.rescheduledFromId;
    }
    return count;
  }

  private async waivedAppointmentIds(
    ids: string[],
    now: Date,
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const pending =
      await this.prismaService.appointmentRescheduleRequest.findMany({
        where: {
          appointmentId: { in: ids },
          status: RescheduleRequestStatus.PENDING,
          expiresAt: { gt: now },
        },
        select: { appointmentId: true, delayMinutes: true },
      });
    const minimum = readSchedulingPolicy().delayWaiverMinutes;
    return new Set(
      pending
        .filter((row) => qualifiesForPenaltyWaiver(row.delayMinutes, minimum))
        .map((row) => row.appointmentId),
    );
  }

  private async notify(
    userId: string,
    type: NotificationType,
    title: string,
    body: string,
    appointmentId?: string,
  ): Promise<void> {
    try {
      await this.notifications.createNotification(userId, type, {
        title,
        body,
        appointmentId,
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Notification failed';
      await this.prismaService.notificationOutbox.create({
        data: {
          dedupeKey: `notice:${type}:${userId}:${appointmentId ?? 'none'}:${Date.now()}`,
          queue: 'notification',
          jobName: 'createNotification',
          payload: {
            userId,
            type,
            title,
            body,
            ...(appointmentId ? { appointmentId } : {}),
          },
          runAt: new Date(),
          lastError: message,
        },
      });
    }
  }
}

function requiredInstant(value: string): Date {
  try {
    return parseInstant(value);
  } catch {
    throw new BadRequestException('Invalid start time');
  }
}

function readable(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.message;
  return '';
}

function isUniqueConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: string }).code === 'P2002'
  );
}
