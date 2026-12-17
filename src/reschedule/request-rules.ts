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
 * A later delay shields a no-show while it is pending, and after it closes
 * when it was still open at the original start. An earlier proposal does not.
 */
export function shieldsNoShow(input: {
  delayMinutes: number;
  createdAt: Date;
  respondedAt: Date | null;
  status: string;
  originalStartAt: Date;
}): boolean {
  if (input.delayMinutes <= 0) return false;
  if (input.status === 'PENDING') return true;
  const start = input.originalStartAt.getTime();
  const opened = input.createdAt.getTime();
  const closed = input.respondedAt?.getTime();
  if (closed === undefined) return opened >= start;
  return opened >= start || closed >= start;
}

export function shouldReleaseOriginalJobs(input: {
  delayMinutes: number;
  originalStartAt: Date;
  now: Date;
}): boolean {
  return (
    input.delayMinutes > 0 &&
    input.originalStartAt.getTime() <= input.now.getTime()
  );
}

export function changeBlock(input: {
  status: AppointmentStatus;
  startAt: Date;
  endAt: Date;
  checkedIn: boolean;
  now: Date;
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
  if (input.endAt.getTime() <= input.now.getTime()) {
    return 'This appointment has already ended';
  }
  if (input.startAt.getTime() <= input.now.getTime()) {
    return null;
  }
  return null;
}
