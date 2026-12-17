export type SchedulingPolicy = {
  cancellationNoticeHours: number;
  rescheduleNoticeHours: number;
  rescheduleLimit: number;
  rescheduleRequestHours: number;
  delayWaiverMinutes: number;
  checkInEarlyMinutes: number;
  noShowAfterMinutes: number;
  bookingIncrementMinutes: number;
  currency: string;
};

function readInteger(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
  name: string,
): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${name} must be an integer from ${minimum} to ${maximum}`);
  }
  return parsed;
}

export function readSchedulingPolicy(
  env: NodeJS.ProcessEnv = process.env,
): SchedulingPolicy {
  const grace = readInteger(env.GRACE_MINUTES, 10, 0, 24 * 60, 'GRACE_MINUTES');
  return {
    cancellationNoticeHours: readInteger(
      env.CANCELLATION_NOTICE_HOURS,
      24,
      0,
      24 * 366,
      'CANCELLATION_NOTICE_HOURS',
    ),
    rescheduleNoticeHours: readInteger(
      env.RESCHEDULE_NOTICE_HOURS,
      24,
      0,
      24 * 366,
      'RESCHEDULE_NOTICE_HOURS',
    ),
    rescheduleLimit: readInteger(
      env.RESCHEDULE_LIMIT,
      3,
      0,
      20,
      'RESCHEDULE_LIMIT',
    ),
    rescheduleRequestHours: readInteger(
      env.RESCHEDULE_REQUEST_HOURS,
      24,
      1,
      24 * 30,
      'RESCHEDULE_REQUEST_HOURS',
    ),
    delayWaiverMinutes: readInteger(
      env.DELAY_WAIVER_MINUTES,
      10,
      1,
      24 * 60,
      'DELAY_WAIVER_MINUTES',
    ),
    checkInEarlyMinutes: readInteger(
      env.CHECKIN_EARLY_MINUTES,
      30,
      0,
      24 * 60 * 30,
      'CHECKIN_EARLY_MINUTES',
    ),
    noShowAfterMinutes: readInteger(
      env.LATE_THRESHOLD_MIN,
      grace,
      0,
      24 * 60,
      'LATE_THRESHOLD_MIN',
    ),
    bookingIncrementMinutes: readInteger(
      env.BOOKING_INCREMENT_MINUTES,
      15,
      1,
      24 * 60,
      'BOOKING_INCREMENT_MINUTES',
    ),
    currency: (env.DEFAULT_CURRENCY ?? 'USD').trim() || 'USD',
  };
}
