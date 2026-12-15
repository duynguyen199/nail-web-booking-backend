import { BadRequestException } from '@nestjs/common';
import { slotsInside } from './intervals';
import { zonedTimeToUtc } from './time-zone';
import {
  closureOn,
  parseWorkingHours,
  periodsToIntervals,
  windowsForLocalDate,
} from './working-hours';

describe('working hours', () => {
  it('keeps a legacy start and end on every weekday', () => {
    const schedule = parseWorkingHours({ start: '09:00', end: '17:00' }, 'UTC');
    expect(schedule.week.monday).toEqual([{ start: '09:00', end: '17:00' }]);
    expect(schedule.week.sunday).toEqual([{ start: '09:00', end: '17:00' }]);
  });

  it('keeps weekday strings, lunch gaps, and days off', () => {
    const schedule = parseWorkingHours(
      {
        monday: ['09:00-12:00', '13:00-17:00'],
        tuesday: [],
        timeZone: 'America/New_York',
      },
      null,
    );
    expect(schedule.timeZone).toBe('America/New_York');
    expect(schedule.week.monday).toEqual([
      { start: '09:00', end: '12:00' },
      { start: '13:00', end: '17:00' },
    ]);
    expect(schedule.week.tuesday).toEqual([]);
    expect(schedule.week.wednesday).toEqual([]);
  });

  it('reads holidays and vacations from the weekly document', () => {
    const schedule = parseWorkingHours(
      {
        week: { monday: [{ start: '09:00', end: '17:00' }] },
        holidays: [{ date: '2026-12-25', name: 'Christmas' }],
        vacations: [
          { startDate: '2026-12-28', endDate: '2026-12-30', name: 'Away' },
        ],
      },
      'UTC',
    );
    expect(closureOn(schedule, '2026-12-25')).toBe('holiday');
    expect(closureOn(schedule, '2026-12-29')).toBe('vacation');
    expect(closureOn(schedule, '2026-12-21')).toBeNull();
  });

  it('rejects an overlapping lunch period and an unknown time zone', () => {
    expect(() =>
      parseWorkingHours({ monday: ['09:00-13:00', '12:00-17:00'] }, 'UTC'),
    ).toThrow(BadRequestException);
    expect(() =>
      parseWorkingHours(
        { monday: ['09:00-17:00'], timeZone: 'Not/AZone' },
        null,
      ),
    ).toThrow(BadRequestException);
  });

  it('allows a slot that ends exactly at closing and shifts with daylight saving', () => {
    const windows = periodsToIntervals(
      '2026-12-21',
      [{ start: '09:00', end: '17:00' }],
      'UTC',
    );
    const slots = slotsInside(windows, 60, 0, new Date('2026-12-01T00:00:00Z'));
    expect(slots.at(-1)?.start.toISOString()).toBe('2026-12-21T16:00:00.000Z');
    expect(slots.at(-1)?.end.toISOString()).toBe('2026-12-21T17:00:00.000Z');
    expect(
      slots.some(
        (slot) => slot.end.toISOString() === '2026-12-21T18:00:00.000Z',
      ),
    ).toBe(false);

    expect(
      zonedTimeToUtc('2026-01-12', '09:00', 'America/New_York').toISOString(),
    ).toBe('2026-01-12T14:00:00.000Z');
    expect(
      zonedTimeToUtc('2026-07-13', '09:00', 'America/New_York').toISOString(),
    ).toBe('2026-07-13T13:00:00.000Z');
    expect(() =>
      zonedTimeToUtc('2026-03-08', '02:30', 'America/New_York'),
    ).toThrow('does not exist');
  });

  it('keeps the earlier instant when a local time repeats and rejects a gap', () => {
    const earlier = zonedTimeToUtc('2026-11-01', '01:30', 'America/New_York');
    expect(earlier.toISOString()).toBe('2026-11-01T05:30:00.000Z');
    expect(() =>
      zonedTimeToUtc('2026-03-08', '02:00', 'America/New_York'),
    ).toThrow('does not exist');
  });

  it('lets a working period cross midnight', () => {
    const schedule = parseWorkingHours(
      {
        timeZone: 'America/New_York',
        week: {
          monday: [{ start: '22:00', end: '02:00' }],
          tuesday: [{ start: '09:00', end: '17:00' }],
        },
        holidays: [{ date: '2027-02-02' }],
      },
      null,
    );
    expect(schedule.week.monday).toEqual([{ start: '22:00', end: '02:00' }]);
    const monday = windowsForLocalDate(
      schedule,
      '2027-02-01',
      'America/New_York',
    );
    expect(monday).toEqual([
      {
        start: new Date('2027-02-02T03:00:00.000Z'),
        end: new Date('2027-02-02T05:00:00.000Z'),
      },
    ]);
    const openTuesday = parseWorkingHours(
      {
        timeZone: 'America/New_York',
        monday: ['22:00-02:00'],
      },
      null,
    );
    const tuesday = windowsForLocalDate(
      openTuesday,
      '2027-02-02',
      'America/New_York',
    );
    expect(tuesday[0]?.start.toISOString()).toBe('2027-02-02T03:00:00.000Z');
    expect(tuesday[0]?.end.toISOString()).toBe('2027-02-02T07:00:00.000Z');
    const slots = slotsInside(
      tuesday,
      60,
      0,
      new Date('2027-01-01T00:00:00Z'),
    ).filter(
      (slot) =>
        slot.start.toISOString().startsWith('2027-02-02T05') ||
        slot.start.toISOString().startsWith('2027-02-02T06'),
    );
    expect(slots.map((slot) => slot.start.toISOString())).toContain(
      '2027-02-02T05:00:00.000Z',
    );
  });

  it('drops a slot that would run through the lunch gap', () => {
    const windows = periodsToIntervals(
      '2026-12-21',
      [
        { start: '09:00', end: '12:00' },
        { start: '13:00', end: '17:00' },
      ],
      'UTC',
    );
    const slots = slotsInside(windows, 60, 0, new Date('2026-12-01T00:00:00Z'));
    const starts = slots.map((slot) => slot.start.toISOString());
    expect(starts).toContain('2026-12-21T11:00:00.000Z');
    expect(starts).not.toContain('2026-12-21T11:30:00.000Z');
    expect(starts).toContain('2026-12-21T16:00:00.000Z');
  });
});
