import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from 'generated/prisma';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  rangesConflict,
  slotsInside,
  subtractIntervals,
  unionIntervals,
} from './intervals';
import { readSchedulingPolicy } from './policy';
import { resolveTechnicianUserId } from './technician-id';
import { localDayBounds, zonedParts } from './time-zone';
import {
  closureOn,
  parseWorkingHours,
  windowsForLocalDate,
  type WorkingSchedule,
} from './working-hours';
import { blockingStatuses } from './no-show';

export type ServiceQuote = {
  techUserId: string;
  profileId: string;
  serviceId: string;
  technicianServiceId: string;
  portfolioImageId: string | null;
  serviceName: string;
  price: number;
  durationMinutes: number;
  currency: string;
  bufferMinutes: number;
  timeZone: string;
};

type BookingDb = PrismaService | Prisma.TransactionClient;

@Injectable()
export class ScheduleService {
  constructor(private readonly prisma: PrismaService) {}

  async quote(
    requestedTechId: string,
    serviceId: string,
    portfolioImageId?: string,
  ): Promise<ServiceQuote> {
    const techUserId = await resolveTechnicianUserId(
      this.prisma,
      requestedTechId,
    );
    const tech = await this.requireBookableTechnician(this.prisma, techUserId);
    const offering = await this.prisma.technicianService.findUnique({
      where: { techId_serviceId: { techId: techUserId, serviceId } },
      include: { service: true },
    });
    if (!offering || !offering.isActive || !offering.service.isActive) {
      throw new BadRequestException(
        'This technician does not offer that service',
      );
    }
    if (offering.durationMinutes < 1) {
      throw new BadRequestException(
        'Service duration must be at least one minute',
      );
    }
    let designId: string | null = null;
    if (portfolioImageId) {
      const design = await this.prisma.portfolioImage.findUnique({
        where: { id: portfolioImageId },
      });
      if (!design || design.techId !== techUserId) {
        throw new BadRequestException(
          'Selected design is not part of this technician portfolio',
        );
      }
      if (design.deletedAt) {
        throw new BadRequestException('This design is no longer available');
      }
      if (design.publication !== 'PUBLISHED') {
        throw new BadRequestException('This design is not published');
      }
      if (design.audience !== 'PUBLIC') {
        throw new BadRequestException('This design is not available to book');
      }
      if (design.technicianServiceId !== offering.id) {
        throw new BadRequestException(
          'Selected design is not offered with this service',
        );
      }
      designId = design.id;
    }
    return {
      techUserId,
      profileId: tech.profile.id,
      serviceId,
      technicianServiceId: offering.id,
      portfolioImageId: designId,
      serviceName: offering.service.name,
      price: offering.price,
      durationMinutes: offering.durationMinutes,
      currency: readSchedulingPolicy().currency,
      bufferMinutes: tech.profile.bufferMinutes,
      timeZone: tech.timeZone,
    };
  }

  async availableSlots(
    requestedTechId: string,
    serviceId: string,
    date: string,
    portfolioImageId?: string,
    now = new Date(),
  ) {
    const quote = await this.quote(
      requestedTechId,
      serviceId,
      portfolioImageId,
    );
    const localDate = this.localDate(date, quote.timeZone);
    const plan = await this.dayPlan(
      this.prisma,
      quote.techUserId,
      localDate,
      quote.bufferMinutes,
    );
    const open = plan.closure ? [] : plan.open;
    const increment = readSchedulingPolicy().bookingIncrementMinutes;
    const slots = slotsInside(
      open,
      quote.durationMinutes,
      quote.bufferMinutes,
      now,
      increment,
      plan.openings,
    )
      .filter(
        (slot) => zonedParts(slot.start, quote.timeZone).date === localDate,
      )
      .filter(
        (slot) =>
          !plan.appointments.some((appointment) =>
            rangesConflict(
              slot.start,
              slot.end,
              appointment.startAt,
              appointment.endAt,
              quote.bufferMinutes,
              appointment.bufferMinutes,
            ),
          ),
      );
    return {
      techId: quote.techUserId,
      profileId: quote.profileId,
      serviceId: quote.serviceId,
      technicianServiceId: quote.technicianServiceId,
      portfolioImageId: quote.portfolioImageId,
      date: localDate,
      timeZone: quote.timeZone,
      price: quote.price,
      durationMinutes: quote.durationMinutes,
      currency: quote.currency,
      bufferMinutes: quote.bufferMinutes,
      closed: plan.closure,
      availableSlots: slots.map((slot) => ({
        startAt: slot.start,
        endAt: slot.end,
      })),
    };
  }

  async lockTechnician(db: BookingDb, techUserId: string): Promise<void> {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${techUserId}))`;
  }

  async assertBookable(
    db: BookingDb,
    input: {
      techUserId: string;
      start: Date;
      end: Date;
      bufferMinutes: number;
      ignoreAppointmentId?: string;
    },
  ): Promise<void> {
    const tech = await this.requireBookableTechnician(db, input.techUserId);
    const localDate = zonedParts(input.start, tech.timeZone).date;
    const plan = await this.dayPlan(
      db,
      input.techUserId,
      localDate,
      input.bufferMinutes,
    );
    if (plan.closure) {
      throw new BadRequestException(
        'The technician is not available on this date',
      );
    }
    const fits = plan.open.some(
      (window) =>
        input.start.getTime() >= window.start.getTime() &&
        input.end.getTime() <= window.end.getTime(),
    );
    if (!fits) {
      throw new BadRequestException('Appointment times outside working hours');
    }
    const conflict = plan.appointments.some(
      (appointment) =>
        appointment.id !== input.ignoreAppointmentId &&
        rangesConflict(
          input.start,
          input.end,
          appointment.startAt,
          appointment.endAt,
          input.bufferMinutes,
          appointment.bufferMinutes,
        ),
    );
    if (conflict) {
      throw new ConflictException('This time is already booked');
    }
  }

  localDate(date: string, timeZone: string): string {
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
    const parsed = new Date(date);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('Invalid date format');
    }
    return zonedParts(parsed, timeZone).date;
  }

  private async requireBookableTechnician(db: BookingDb, techUserId: string) {
    const profile = await db.nailTechProfile.findUnique({
      where: { userId: techUserId },
      include: { user: true },
    });
    if (!profile || profile.user.role !== 'NAIL_TECH') {
      throw new NotFoundException('Nail tech not found');
    }
    if (profile.user.accountStatus !== 'ACTIVE') {
      throw new ForbiddenException('Account is not active');
    }
    if (profile.user.technicianStatus !== 'APPROVED') {
      throw new ForbiddenException('Technician is not approved');
    }
    let schedule: WorkingSchedule;
    try {
      schedule = parseWorkingHours(profile.workingHours, profile.timeZone);
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        'Technician working hours are not configured',
      );
    }
    const timeZone = schedule.timeZone ?? profile.timeZone ?? 'UTC';
    return { profile, timeZone, schedule };
  }

  private async dayPlan(
    db: BookingDb,
    techUserId: string,
    localDate: string,
    proposedBufferMinutes: number,
  ) {
    const tech = await this.requireBookableTechnician(db, techUserId);
    const bounds = localDayBounds(localDate, tech.timeZone);
    const closure = closureOn(tech.schedule, localDate);
    const weekly = closure
      ? []
      : windowsForLocalDate(tech.schedule, localDate, tech.timeZone);
    const queryStart = new Date(bounds.start.getTime() - 24 * 60 * 60 * 1000);
    const queryEnd = new Date(bounds.end.getTime() + 24 * 60 * 60 * 1000);
    const rows = await db.availability.findMany({
      where: {
        techId: techUserId,
        startAt: { lt: queryEnd },
        endAt: { gt: queryStart },
      },
    });
    const extra = closure
      ? []
      : rows
          .filter((row) => row.status === 'AVAILABLE')
          .map((row) => ({ start: row.startAt, end: row.endAt }));
    const blocks = rows
      .filter((row) => row.status !== 'AVAILABLE')
      .map((row) => ({ start: row.startAt, end: row.endAt }));
    const open = subtractIntervals(
      unionIntervals([...weekly, ...extra]),
      blocks,
    ).filter((interval) => interval.end.getTime() > interval.start.getTime());
    const coverageStart = open.reduce(
      (earliest, interval) =>
        interval.start.getTime() < earliest.getTime()
          ? interval.start
          : earliest,
      bounds.start,
    );
    const coverageEnd = open.reduce(
      (latest, interval) =>
        interval.end.getTime() > latest.getTime() ? interval.end : latest,
      bounds.end,
    );
    const proposedBufferMs = Math.max(0, proposedBufferMinutes) * 60_000;
    const statuses = blockingStatuses();
    const booked = await db.$queryRaw<AppointmentSpan[]>`
      SELECT id, "startAt", "endAt", "bufferMinutes"
      FROM "Appointment"
      WHERE "techId" = ${techUserId}
        AND "status"::text IN (${Prisma.join(statuses)})
        AND "startAt" < ${new Date(coverageEnd.getTime() + proposedBufferMs)}
        AND "endAt" + ("bufferMinutes" * INTERVAL '1 minute') > ${coverageStart}
    `;
    const appointments = booked.map((row) => ({
      id: row.id,
      startAt: asDate(row.startAt),
      endAt: asDate(row.endAt),
      bufferMinutes: Number(row.bufferMinutes),
    }));
    const reserved = appointments.map((appointment) => ({
      start: appointment.startAt,
      end: new Date(
        appointment.endAt.getTime() + appointment.bufferMinutes * 60_000,
      ),
    }));
    const openings = subtractIntervals(open, reserved)
      .filter((interval) => interval.end.getTime() > interval.start.getTime())
      .map((interval) => interval.start);
    return { open, appointments, openings, closure };
  }
}

type AppointmentSpan = {
  id: string;
  startAt: Date | string;
  endAt: Date | string;
  bufferMinutes: number | string;
};

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}
