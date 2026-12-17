import { Prisma, RescheduleRequestStatus } from 'generated/prisma';
import { PrismaService } from 'src/prisma/prisma.service';
import { rangesConflict } from './intervals';

type ExpireDb = PrismaService | Prisma.TransactionClient;

export const DELAY_PRESETS = [10, 15, 30, 45, 60] as const;

const MIN_DELAY_MINUTES = -14 * 24 * 60;
const MAX_DELAY_MINUTES = 60 * 24 * 60;

export type ProposedWindow = {
  start: Date;
  end: Date;
  delayMinutes: number;
};

export function proposedWindow(
  originalStart: Date,
  durationMinutes: number,
  input: { delayMinutes?: number; proposedStartAt?: Date },
): ProposedWindow {
  if (input.delayMinutes === undefined && !input.proposedStartAt) {
    throw new Error('Choose a delay or another time');
  }
  if (
    input.delayMinutes !== undefined &&
    (!Number.isInteger(input.delayMinutes) ||
      input.delayMinutes < MIN_DELAY_MINUTES ||
      input.delayMinutes > MAX_DELAY_MINUTES ||
      input.delayMinutes === 0)
  ) {
    throw new Error(
      'The delay must be a whole number of minutes other than zero',
    );
  }
  const start =
    input.proposedStartAt ??
    new Date(originalStart.getTime() + (input.delayMinutes ?? 0) * 60_000);
  if (Number.isNaN(start.getTime())) throw new Error('Invalid proposed time');
  const delayMinutes = Math.round(
    (start.getTime() - originalStart.getTime()) / 60_000,
  );
  if (
    input.delayMinutes !== undefined &&
    input.proposedStartAt &&
    delayMinutes !== input.delayMinutes
  ) {
    throw new Error('The delay does not match the proposed time');
  }
  if (
    delayMinutes < MIN_DELAY_MINUTES ||
    delayMinutes > MAX_DELAY_MINUTES ||
    delayMinutes === 0
  ) {
    throw new Error('Choose a time within 60 days');
  }
  return {
    start,
    end: new Date(start.getTime() + durationMinutes * 60_000),
    delayMinutes,
  };
}

export function requestExpiry(
  createdAt: Date,
  originalStart: Date,
  hours: number,
): Date {
  const limit = new Date(createdAt.getTime() + hours * 3_600_000);
  return originalStart.getTime() < limit.getTime() ? originalStart : limit;
}

export function delayRequestBlock(
  status: string,
  startAt: Date,
  now: Date,
): string | null {
  if (status === 'CHECKED_IN')
    return 'A checked-in appointment cannot be moved.';
  if (status === 'CANCELLED') return 'A cancelled appointment cannot be moved.';
  if (status === 'COMPLETED') return 'A completed appointment cannot be moved.';
  if (status === 'NO_SHOW') return 'A no-show appointment cannot be moved.';
  if (status !== 'CONFIRMED') {
    return 'Only a confirmed appointment can be sent for client approval.';
  }
  if (startAt.getTime() <= now.getTime()) {
    return 'This appointment has already started.';
  }
  return null;
}

export function proposalsConflict(
  start: Date,
  end: Date,
  bufferMinutes: number,
  otherStart: Date,
  otherEnd: Date,
  otherBufferMinutes: number,
): boolean {
  return rangesConflict(
    start,
    end,
    otherStart,
    otherEnd,
    bufferMinutes,
    otherBufferMinutes,
  );
}

export class ActionRateLimiter {
  private readonly hits = new Map<string, number[]>();

  consume(
    key: string,
    max: number,
    windowMs: number,
    now = Date.now(),
  ): boolean {
    const recent = (this.hits.get(key) ?? []).filter(
      (at) => now - at < windowMs,
    );
    if (recent.length >= max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

export async function expireRescheduleRequests(db: ExpireDb, now = new Date()) {
  const due = await db.appointmentRescheduleRequest.findMany({
    where: {
      status: RescheduleRequestStatus.PENDING,
      expiresAt: { lte: now },
    },
    select: {
      id: true,
      appointmentId: true,
      clientId: true,
      technicianId: true,
    },
  });
  const expired: typeof due = [];
  for (const row of due) {
    const updated = await db.appointmentRescheduleRequest.updateMany({
      where: { id: row.id, status: RescheduleRequestStatus.PENDING },
      data: { status: RescheduleRequestStatus.EXPIRED, respondedAt: now },
    });
    if (updated.count === 1) expired.push(row);
  }
  return expired;
}
