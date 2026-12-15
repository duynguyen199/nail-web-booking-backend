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
  type Interval,
} from './intervals';
import { readSchedulingPolicy } from './policy';
import { resolveTechnicianUserId } from './technician-id';
import { localDayBounds, weekdayForDate, zonedParts } from './time-zone';
import {
  closureOn,
  parseWorkingHours,
  periodsToIntervals,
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
    const plan = await this.dayPlan(this.prisma, quote.techUserId, localDate);
    const open = plan.closure ? [] : plan.open;
    const slots = slotsInside(
      open,
      quote.durationMinutes,
      quote.bufferMinutes,
      now,
    ).filter(
      (slot) =>
        !plan.appointments.some((appointment) =>
          rangesConflict(
            slot.start,
            slot.end,
            appointment.startAt,
            appointment.endAt,
            quote.bufferMinutes,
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
    const plan = await this.dayPlan(db, input.techUserId, localDate);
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

  private async dayPlan(db: BookingDb, techUserId: string, localDate: string) {
    const tech = await this.requireBookableTechnician(db, techUserId);
    const bounds = localDayBounds(localDate, tech.timeZone);
    const weekday = weekdayForDate(localDate, tech.timeZone);
    const closure = closureOn(tech.schedule, localDate);
    const weekly = closure
      ? []
      : periodsToIntervals(
          localDate,
          tech.schedule.week[weekday],
          tech.timeZone,
        );
    const rows = await db.availability.findMany({
      where: {
        techId: techUserId,
        startAt: { lt: bounds.end },
        endAt: { gt: bounds.start },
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
    const clipped = subtractIntervals(
      unionIntervals([...weekly, ...extra]),
      blocks,
    )
      .map((interval) => clip(interval, bounds))
      .filter((interval) => interval.end.getTime() > interval.start.getTime());
    const bufferMs = tech.profile.bufferMinutes * 60_000;
    const appointments = await db.appointment.findMany({
      where: {
        techId: techUserId,
        status: { in: blockingStatuses() },
        startAt: { lt: new Date(bounds.end.getTime() + bufferMs) },
        endAt: { gt: new Date(bounds.start.getTime() - bufferMs) },
      },
      select: { id: true, startAt: true, endAt: true },
    });
    return { open: clipped, appointments, closure };
  }
}

function clip(interval: Interval, bounds: Interval): Interval {
  return {
    start:
      interval.start.getTime() < bounds.start.getTime()
        ? bounds.start
        : interval.start,
    end:
      interval.end.getTime() > bounds.end.getTime() ? bounds.end : interval.end,
  };
}
