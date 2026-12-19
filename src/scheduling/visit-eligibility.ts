import { AppointmentStatus } from 'generated/prisma';
import type { SchedulingPolicy } from './policy';

const CHECK_IN_FROM: ReadonlySet<string> = new Set([
  AppointmentStatus.CONFIRMED,
]);

const CANCEL_FROM: ReadonlySet<string> = new Set([
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
]);

const RESCHEDULE_FROM: ReadonlySet<string> = new Set([
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
]);

const REFERENCE_UPLOAD_CLOSED: ReadonlySet<string> = new Set([
  AppointmentStatus.CANCELLED,
  AppointmentStatus.COMPLETED,
  AppointmentStatus.DENIED,
  AppointmentStatus.NO_SHOW,
  AppointmentStatus.RESCHEDULED,
]);

export type VisitEligibility = {
  canCheckIn: boolean;
  checkInOpensAt: string;
  checkInClosesAt: string;
  checkInUnavailableReason: string | null;
  serverTime: string;
  technicianTimeZone: string;
  canCancel: boolean;
  cancelUnavailableReason: string | null;
  cancellationNoticeWaived: boolean;
  canReschedule: boolean;
  rescheduleUnavailableReason: string | null;
  rescheduleNoticeWaived: boolean;
};

export function referenceUploadBlock(status: string): string | null {
  if (!REFERENCE_UPLOAD_CLOSED.has(status)) return null;
  if (status === AppointmentStatus.DENIED) {
    return 'Reference photos cannot be added to a declined appointment';
  }
  if (status === AppointmentStatus.RESCHEDULED) {
    return 'Reference photos stay on the current appointment, not the earlier one';
  }
  return `Reference photos cannot be added to a ${status.toLowerCase().replaceAll('_', '-')} appointment`;
}

export function visitEligibility(input: {
  status: AppointmentStatus;
  startAt: Date;
  role: 'CLIENT' | 'NAIL_TECH' | 'ADMIN';
  now: Date;
  timeZone: string;
  policy: SchedulingPolicy;
  noticeWaived: boolean;
  rescheduleCount: number;
}): VisitEligibility {
  const opens = new Date(
    input.startAt.getTime() - input.policy.checkInEarlyMinutes * 60_000,
  );
  const closes = new Date(
    input.startAt.getTime() + input.policy.noShowAfterMinutes * 60_000,
  );
  const checkIn = checkInState(input.status, input.now, opens, closes);
  const cancel = changeState({
    allowed: CANCEL_FROM.has(input.status),
    confirmed: input.status === AppointmentStatus.CONFIRMED,
    client: input.role === 'CLIENT',
    now: input.now,
    startAt: input.startAt,
    hours: input.policy.cancellationNoticeHours,
    waived: input.noticeWaived,
    verb: 'cancelled',
    blocked: `This appointment cannot be cancelled from ${input.status}`,
  });
  const directMoveBlocked =
    input.status === AppointmentStatus.CONFIRMED && input.role !== 'CLIENT';
  const limitReached = input.rescheduleCount >= input.policy.rescheduleLimit;
  const rescheduleBase = changeState({
    allowed: RESCHEDULE_FROM.has(input.status),
    confirmed: input.status === AppointmentStatus.CONFIRMED,
    client: input.role === 'CLIENT',
    now: input.now,
    startAt: input.startAt,
    hours: input.policy.rescheduleNoticeHours,
    waived: input.noticeWaived,
    verb: 'rescheduled',
    blocked: `This appointment cannot be rescheduled from ${input.status}`,
  });
  let canReschedule = rescheduleBase.allowed;
  let rescheduleUnavailableReason = rescheduleBase.reason;
  if (directMoveBlocked) {
    canReschedule = false;
    rescheduleUnavailableReason =
      'A confirmed appointment stays in place until the client accepts a reschedule request';
  } else if (canReschedule && limitReached) {
    canReschedule = false;
    rescheduleUnavailableReason =
      'This appointment cannot be rescheduled again';
  }
  return {
    canCheckIn: checkIn.allowed,
    checkInOpensAt: opens.toISOString(),
    checkInClosesAt: closes.toISOString(),
    checkInUnavailableReason: checkIn.reason,
    serverTime: input.now.toISOString(),
    technicianTimeZone: input.timeZone.trim() || 'UTC',
    canCancel: cancel.allowed,
    cancelUnavailableReason: cancel.reason,
    cancellationNoticeWaived:
      input.noticeWaived && input.status === AppointmentStatus.CONFIRMED,
    canReschedule,
    rescheduleUnavailableReason,
    rescheduleNoticeWaived:
      input.noticeWaived && input.status === AppointmentStatus.CONFIRMED,
  };
}

function checkInState(
  status: AppointmentStatus,
  now: Date,
  opens: Date,
  closes: Date,
): { allowed: boolean; reason: string | null } {
  if (status === AppointmentStatus.CHECKED_IN) {
    return {
      allowed: false,
      reason: 'This appointment is already checked in',
    };
  }
  if (!CHECK_IN_FROM.has(status)) {
    return {
      allowed: false,
      reason: 'This appointment cannot be checked in',
    };
  }
  if (now.getTime() < opens.getTime()) {
    return { allowed: false, reason: 'Check-in is not open yet' };
  }
  if (now.getTime() > closes.getTime()) {
    return { allowed: false, reason: 'Check-in has closed' };
  }
  return { allowed: true, reason: null };
}

function changeState(input: {
  allowed: boolean;
  confirmed: boolean;
  client: boolean;
  now: Date;
  startAt: Date;
  hours: number;
  waived: boolean;
  verb: string;
  blocked: string;
}): { allowed: boolean; reason: string | null } {
  if (!input.allowed) return { allowed: false, reason: input.blocked };
  if (!input.confirmed || !input.client || input.waived) {
    return { allowed: true, reason: null };
  }
  const latest = input.startAt.getTime() - input.hours * 3_600_000;
  if (input.now.getTime() > latest) {
    return {
      allowed: false,
      reason: `Confirmed appointments must be ${input.verb} at least ${input.hours} hours before they start`,
    };
  }
  return { allowed: true, reason: null };
}
