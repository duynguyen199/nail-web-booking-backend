import { BadRequestException } from '@nestjs/common';
import { AppointmentStatus } from 'generated/prisma';
import { rangesConflict } from 'src/scheduling/intervals';

export const DELAY_PRESETS = [10, 15, 30, 45, 60] as const;
export const MAX_DELAY_MINUTES = 12 * 60;

export type ProposedWindow = {
  start: Date;
  end: Date;
  bufferMinutes: number;
};

export function assertDelayMinutes(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > MAX_DELAY_MINUTES) {
    throw new BadRequestException(
      `Choose ${DELAY_PRESETS.join(', ')} minutes, or a custom delay from 1 to ${MAX_DELAY_MINUTES} minutes`,
    );
  }
}

export function shiftByMinutes(
  start: Date,
  end: Date,
  delayMinutes: number,
): { proposedStartAt: Date; proposedEndAt: Date } {
  const delta = delayMinutes * 60_000;
  return {
    proposedStartAt: new Date(start.getTime() + delta),
    proposedEndAt: new Date(end.getTime() + delta),
  };
}

export function delayBetween(originalStart: Date, proposedStart: Date): number {
  return Math.round(
    (proposedStart.getTime() - originalStart.getTime()) / 60_000,
  );
}

export function sameWindow(
  leftStart: Date,
  leftEnd: Date,
  rightStart: Date,
  rightEnd: Date,
): boolean {
  return (
    leftStart.getTime() === rightStart.getTime() &&
    leftEnd.getTime() === rightEnd.getTime()
  );
}

export function windowsConflict(
  left: ProposedWindow,
  right: ProposedWindow,
): boolean {
  return rangesConflict(
    left.start,
    left.end,
    right.start,
    right.end,
    left.bufferMinutes,
    right.bufferMinutes,
  );
}

export function requestExpiry(
  now: Date,
  proposedStart: Date,
  requestHours: number,
): Date {
  const horizon = now.getTime() + requestHours * 3_600_000;
  return new Date(Math.min(horizon, proposedStart.getTime()));
}

/** Acceptance reads this clock so a test can pin the proposed-start boundary. */
export const clock = {
  now(): Date {
    return new Date();
  },
};

export function proposedStartHasPassed(
  proposedStart: Date,
  now: Date,
): boolean {
  return proposedStart.getTime() <= now.getTime();
}

/**
 * A later proposal of at least `waiverMinutes` lets the client cancel inside
 * the notice window. An earlier proposal does not: the technician is offering
 * to start sooner, not asking the client to wait.
 */
export function qualifiesForPenaltyWaiver(
  delayMinutes: number,
  waiverMinutes: number,
): boolean {
  return delayMinutes >= waiverMinutes;
}

/**
 * When the request stopped covering the original visit.
 * Expiration uses its deadline, not the later time a worker writes the row.
 * Withdrawal, decline, and supersession use the earlier of that action and
 * the deadline, so a late action cannot extend a request that already expired.
 */
export function effectiveClosureAt(input: {
  status: string;
  expiresAt: Date;
  respondedAt: Date | null;
}): Date {
  if (input.status === 'EXPIRED' || input.respondedAt === null) {
    return input.expiresAt;
  }
  return new Date(
    Math.min(input.expiresAt.getTime(), input.respondedAt.getTime()),
  );
}

/**
 * A later delay shields a no-show only when it was still open at the original
 * start. The effective closure is the deadline for expiration and the earlier
 * of the deadline and the action for withdrawal, decline, and supersession.
 * An earlier proposal does not shield anyone.
 */
export function shieldsNoShow(input: {
  delayMinutes: number;
  createdAt: Date;
  respondedAt: Date | null;
  expiresAt: Date;
  status: string;
  originalStartAt: Date;
  now?: Date;
}): boolean {
  if (input.delayMinutes <= 0) return false;
  const start = input.originalStartAt.getTime();
  if (input.createdAt.getTime() >= start) return true;
  const now = input.now?.getTime() ?? Date.now();
  if (input.status === 'PENDING' && input.expiresAt.getTime() > now) {
    return true;
  }
  return effectiveClosureAt(input).getTime() >= start;
}

export function shouldReleaseOriginalJobs(input: {
  delayMinutes: number;
  createdAt: Date;
  respondedAt: Date | null;
  expiresAt: Date;
  status: string;
  originalStartAt: Date;
  now: Date;
}): boolean {
  if (input.originalStartAt.getTime() > input.now.getTime()) return false;
  return shieldsNoShow(input);
}

export function resolutionBlock(input: {
  status: AppointmentStatus;
  checkedIn: boolean;
}): string | null {
  if (input.checkedIn || input.status === AppointmentStatus.CHECKED_IN) {
    return 'This appointment is already checked in';
  }
  if (input.status === AppointmentStatus.CANCELLED) {
    return 'This appointment is cancelled';
  }
  if (input.status === AppointmentStatus.COMPLETED) {
    return 'This appointment is already complete';
  }
  if (input.status === AppointmentStatus.NO_SHOW) {
    return 'This appointment was marked as a no-show';
  }
  if (input.status === AppointmentStatus.DENIED) {
    return 'This appointment was declined';
  }
  if (input.status === AppointmentStatus.RESCHEDULED) {
    return 'This appointment was already rescheduled';
  }
  if (input.status === AppointmentStatus.PENDING) {
    return 'Confirm the appointment before proposing a new time';
  }
  if (input.status !== AppointmentStatus.CONFIRMED) {
    return 'This appointment cannot be rescheduled';
  }
  return null;
}

export function changeBlock(input: {
  status: AppointmentStatus;
  startAt: Date;
  endAt: Date;
  checkedIn: boolean;
  now: Date;
}): string | null {
  const resolved = resolutionBlock(input);
  if (resolved) return resolved;
  if (input.endAt.getTime() <= input.now.getTime()) {
    return 'This appointment has already ended';
  }
  if (input.startAt.getTime() <= input.now.getTime()) {
    return null;
  }
  return null;
}

/**
 * A confirmed appointment with a later technician delay stays acceptable
 * until the proposed start, including after the original end. Completion,
 * cancellation, check-in, and every other resolution still reject it.
 */
export function acceptanceBlock(input: {
  status: AppointmentStatus;
  checkedIn: boolean;
  delayMinutes: number;
  endAt: Date;
  now: Date;
}): string | null {
  const resolved = resolutionBlock(input);
  if (resolved) return resolved;
  if (input.delayMinutes > 0) return null;
  if (input.endAt.getTime() <= input.now.getTime()) {
    return 'This appointment has already ended';
  }
  return null;
}
