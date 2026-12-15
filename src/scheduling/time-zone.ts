const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

export type Weekday = (typeof WEEKDAYS)[number];

export function isWeekday(value: string): value is Weekday {
  return (WEEKDAYS as readonly string[]).includes(value);
}

export function assertTimeZone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(0);
  } catch {
    throw new Error(`Unknown time zone "${timeZone}"`);
  }
}

export type ZonedParts = {
  date: string;
  time: string;
  weekday: Weekday;
};

export function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    weekday: 'long',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = formatter.formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  const hour = read('hour') === '24' ? '00' : read('hour');
  const weekday = read('weekday').toLowerCase();
  if (!isWeekday(weekday)) {
    throw new Error(`Could not resolve a weekday in ${timeZone}`);
  }
  return {
    date: `${read('year')}-${read('month')}-${read('day')}`,
    time: `${hour}:${read('minute')}`,
    weekday,
  };
}

function offsetMilliseconds(instantMs: number, timeZone: string): number {
  const parts = zonedParts(new Date(instantMs), timeZone);
  const [year, month, day] = parts.date.split('-').map(Number);
  const [hour, minute] = parts.time.split(':').map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, 0, 0) - instantMs;
}

export class LocalTimeError extends Error {
  constructor(
    message: string,
    readonly kind: 'invalid' | 'nonexistent',
  ) {
    super(message);
  }
}

export function parseInstant(value: string): Date {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new LocalTimeError(`Invalid time ${value}`, 'invalid');
  }
  return parsed;
}

export function zonedTimeToUtc(
  localDate: string,
  localTime: string,
  timeZone: string,
): Date {
  assertTimeZone(timeZone);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(localDate) ||
    !/^\d{2}:\d{2}$/.test(localTime)
  ) {
    throw new LocalTimeError(
      `Invalid local date or time ${localDate} ${localTime}`,
      'invalid',
    );
  }
  const [year, month, day] = localDate.split('-').map(Number);
  const [hour, minute] = localTime.split(':').map(Number);
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const matches = new Set<number>();
  const consider = (instant: number) => {
    if (!Number.isFinite(instant)) return;
    const seen = zonedParts(new Date(instant), timeZone);
    if (seen.date === localDate && seen.time === localTime) {
      matches.add(instant);
    }
  };
  for (let hourOffset = -14; hourOffset <= 14; hourOffset += 1) {
    const guess = wallAsUtc + hourOffset * 3_600_000;
    consider(wallAsUtc - offsetMilliseconds(guess, timeZone));
  }
  for (const instant of [...matches]) {
    for (const minutes of [30, 60, 90, 120]) {
      const delta = minutes * 60_000;
      consider(instant - delta);
      consider(instant + delta);
    }
  }
  if (matches.size === 0) {
    throw new LocalTimeError(
      `${localDate} ${localTime} does not exist in ${timeZone}`,
      'nonexistent',
    );
  }
  // A fall-back repeats a local time. Keep the earlier occurrence.
  return new Date(Math.min(...matches));
}

export function addCalendarDays(localDate: string, days: number): string {
  const [year, month, day] = localDate.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  const monthText = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const dayText = String(shifted.getUTCDate()).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${monthText}-${dayText}`;
}

export function localDayBounds(
  localDate: string,
  timeZone: string,
): { start: Date; end: Date } {
  return {
    start: zonedTimeToUtc(localDate, '00:00', timeZone),
    end: zonedTimeToUtc(addCalendarDays(localDate, 1), '00:00', timeZone),
  };
}

export function weekdayForDate(localDate: string, timeZone: string): Weekday {
  return zonedParts(zonedTimeToUtc(localDate, '12:00', timeZone), timeZone)
    .weekday;
}
