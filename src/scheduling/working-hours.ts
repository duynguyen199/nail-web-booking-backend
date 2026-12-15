import { BadRequestException } from '@nestjs/common';
import {
  addCalendarDays,
  assertTimeZone,
  isWeekday,
  LocalTimeError,
  type Weekday,
  weekdayForDate,
  zonedTimeToUtc,
} from './time-zone';

export type TimePeriod = {
  start: string;
  end: string;
};

export type HolidayClosure = {
  date: string;
  name: string | null;
};

export type VacationClosure = {
  startDate: string;
  endDate: string;
  name: string | null;
};

export type WorkingSchedule = {
  timeZone: string | null;
  week: Record<Weekday, TimePeriod[]>;
  holidays: HolidayClosure[];
  vacations: VacationClosure[];
};

const WEEKDAYS: Weekday[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function emptyWeek(): Record<Weekday, TimePeriod[]> {
  return {
    sunday: [],
    monday: [],
    tuesday: [],
    wednesday: [],
    thursday: [],
    friday: [],
    saturday: [],
  };
}

export function parseWorkingHours(
  value: unknown,
  fallbackTimeZone: string | null,
): WorkingSchedule {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException(
      'Technician working hours are not configured',
    );
  }
  const record = value as Record<string, unknown>;
  const timeZone = readTimeZone(record.timeZone, fallbackTimeZone);
  const week = readWeek(record);
  return {
    timeZone,
    week,
    holidays: readHolidays(record.holidays),
    vacations: readVacations(record.vacations),
  };
}

export function closureOn(
  schedule: WorkingSchedule,
  localDate: string,
): 'holiday' | 'vacation' | null {
  const holiday = schedule.holidays.find((item) => item.date === localDate);
  if (holiday) return 'holiday';
  const vacation = schedule.vacations.find(
    (item) => item.startDate <= localDate && localDate <= item.endDate,
  );
  return vacation ? 'vacation' : null;
}

export function periodsToIntervals(
  localDate: string,
  periods: TimePeriod[],
  timeZone: string,
): { start: Date; end: Date }[] {
  return periods.map((period) =>
    periodInterval(localDate, period, timeZone, false),
  );
}

export function windowsForLocalDate(
  schedule: WorkingSchedule,
  localDate: string,
  timeZone: string,
): { start: Date; end: Date }[] {
  if (closureOn(schedule, localDate)) return [];
  const previous = addCalendarDays(localDate, -1);
  const next = addCalendarDays(localDate, 1);
  const intervals: { start: Date; end: Date }[] = [];
  if (!closureOn(schedule, previous)) {
    const previousDay = weekdayForDate(previous, timeZone);
    for (const period of schedule.week[previousDay]) {
      if (!crossesMidnight(period)) continue;
      intervals.push(periodInterval(previous, period, timeZone, false));
    }
  }
  const weekday = weekdayForDate(localDate, timeZone);
  const nextClosed = closureOn(schedule, next) !== null;
  for (const period of schedule.week[weekday]) {
    intervals.push(periodInterval(localDate, period, timeZone, nextClosed));
  }
  return intervals;
}

function periodInterval(
  localDate: string,
  period: TimePeriod,
  timeZone: string,
  stopAtNextMidnight: boolean,
): { start: Date; end: Date } {
  const start = localInstant(localDate, period.start, timeZone);
  if (!crossesMidnight(period)) {
    return {
      start,
      end: localInstant(localDate, period.end, timeZone),
    };
  }
  const next = addCalendarDays(localDate, 1);
  return {
    start,
    end: stopAtNextMidnight
      ? localInstant(next, '00:00', timeZone)
      : localInstant(next, period.end, timeZone),
  };
}

function localInstant(
  localDate: string,
  localTime: string,
  timeZone: string,
): Date {
  try {
    return zonedTimeToUtc(localDate, localTime, timeZone);
  } catch (error) {
    if (error instanceof LocalTimeError) {
      throw new BadRequestException(error.message);
    }
    throw error;
  }
}

function crossesMidnight(period: TimePeriod): boolean {
  return period.end < period.start;
}

function readTimeZone(value: unknown, fallback: string | null): string | null {
  const candidate =
    typeof value === 'string' && value.trim() ? value.trim() : fallback;
  if (!candidate) return null;
  try {
    assertTimeZone(candidate);
  } catch {
    throw new BadRequestException(
      'timeZone must be an IANA name such as America/New_York',
    );
  }
  return candidate;
}

function readWeek(
  record: Record<string, unknown>,
): Record<Weekday, TimePeriod[]> {
  if (isObject(record.week)) {
    const week = emptyWeek();
    for (const day of WEEKDAYS) {
      week[day] = readPeriods(record.week[day], day);
    }
    return week;
  }
  const weekdayKeys = Object.keys(record).filter((key) =>
    isWeekday(key.toLowerCase()),
  );
  if (weekdayKeys.length > 0) {
    const week = emptyWeek();
    for (const key of weekdayKeys) {
      const day = key.toLowerCase() as Weekday;
      week[day] = readPeriods(record[key], day);
    }
    return week;
  }
  if (typeof record.start === 'string' && typeof record.end === 'string') {
    const period = onePeriod(record.start, record.end, 'working hours');
    const week = emptyWeek();
    for (const day of WEEKDAYS) week[day] = [{ ...period }];
    return week;
  }
  throw new BadRequestException('Technician working hours are not configured');
}

function readPeriods(value: unknown, label: string): TimePeriod[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new BadRequestException(
      `${label} working hours must be a list of periods`,
    );
  }
  const periods = value.map((item) => readPeriod(item, label));
  const ordered = [...periods].sort(
    (left, right) => span(left).start - span(right).start,
  );
  for (let index = 1; index < ordered.length; index += 1) {
    if (span(ordered[index]).start < span(ordered[index - 1]).end) {
      throw new BadRequestException(`${label} working periods overlap`);
    }
  }
  return ordered;
}

function span(period: TimePeriod): { start: number; end: number } {
  const start = minutes(period.start);
  const end = minutes(period.end);
  return { start, end: end <= start ? end + 24 * 60 : end };
}

function minutes(value: string): number {
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

function readPeriod(value: unknown, label: string): TimePeriod {
  if (typeof value === 'string') {
    const [start, end] = value.split('-');
    if (!start || !end || value.split('-').length !== 2) {
      throw new BadRequestException(
        `${label} periods must look like 09:00-17:00`,
      );
    }
    return onePeriod(start, end, label);
  }
  if (
    isObject(value) &&
    typeof value.start === 'string' &&
    typeof value.end === 'string'
  ) {
    return onePeriod(value.start, value.end, label);
  }
  throw new BadRequestException(
    `${label} has a working period that is not a time range`,
  );
}

function onePeriod(start: string, end: string, label: string): TimePeriod {
  if (!TIME_PATTERN.test(start) || !TIME_PATTERN.test(end) || start === end) {
    throw new BadRequestException(
      `${label} periods must be HH:mm ranges and cannot have zero length`,
    );
  }
  return { start, end };
}

function readHolidays(value: unknown): HolidayClosure[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new BadRequestException('holidays must be a list of dates');
  }
  return value.map((item) => {
    if (typeof item === 'string')
      return { date: requireDate(item), name: null };
    if (isObject(item) && typeof item.date === 'string') {
      return {
        date: requireDate(item.date),
        name: typeof item.name === 'string' ? item.name : null,
      };
    }
    throw new BadRequestException('Each holiday needs a YYYY-MM-DD date');
  });
}

function readVacations(value: unknown): VacationClosure[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new BadRequestException('vacations must be a list of date ranges');
  }
  return value.map((item) => {
    if (
      !isObject(item) ||
      typeof item.startDate !== 'string' ||
      typeof item.endDate !== 'string'
    ) {
      throw new BadRequestException(
        'Each vacation needs startDate and endDate as YYYY-MM-DD',
      );
    }
    const startDate = requireDate(item.startDate);
    const endDate = requireDate(item.endDate);
    if (startDate > endDate) {
      throw new BadRequestException(
        'A vacation must start on or before its end date',
      );
    }
    return {
      startDate,
      endDate,
      name: typeof item.name === 'string' ? item.name : null,
    };
  });
}

function requireDate(value: string): string {
  if (!DATE_PATTERN.test(value)) {
    throw new BadRequestException('Dates must use YYYY-MM-DD');
  }
  return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
