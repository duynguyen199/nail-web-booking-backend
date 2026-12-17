import { AppointmentStatus } from 'generated/prisma';
import { zonedParts, zonedTimeToUtc } from 'src/scheduling/time-zone';
import {
  assertDelayMinutes,
  changeBlock,
  DELAY_PRESETS,
  qualifiesForPenaltyWaiver,
  requestExpiry,
  shieldsNoShow,
  shiftByMinutes,
  proposedStartHasPassed,
  windowsConflict,
} from './request-rules';

describe('reschedule request rules', () => {
  it('accepts the presets and a custom delay', () => {
    for (const minutes of DELAY_PRESETS) {
      expect(() => assertDelayMinutes(minutes)).not.toThrow();
    }
    expect(() => assertDelayMinutes(90)).not.toThrow();
    expect(() => assertDelayMinutes(0)).toThrow(/custom delay/);
    expect(() => assertDelayMinutes(721)).toThrow(/custom delay/);
  });

  it('moves both ends by real minutes across the spring-forward gap', () => {
    const start = zonedTimeToUtc('2026-03-08', '01:30', 'America/New_York');
    const end = new Date(start.getTime() + 60 * 60_000);
    const shifted = shiftByMinutes(start, end, 60);
    expect(shifted.proposedStartAt.getTime() - start.getTime()).toBe(
      60 * 60_000,
    );
    expect(shifted.proposedEndAt.getTime() - end.getTime()).toBe(60 * 60_000);
    expect(zonedParts(shifted.proposedStartAt, 'America/New_York').time).toBe(
      '03:30',
    );
    expect(() =>
      zonedTimeToUtc('2026-03-08', '02:30', 'America/New_York'),
    ).toThrow(/does not exist/);
  });

  it('keeps a 60 minute delay when the local clock falls back', () => {
    const start = zonedTimeToUtc('2026-11-01', '01:30', 'America/New_York');
    const end = new Date(start.getTime() + 60 * 60_000);
    const shifted = shiftByMinutes(start, end, 60);
    expect(shifted.proposedStartAt.getTime() - start.getTime()).toBe(
      60 * 60_000,
    );
    expect(zonedParts(start, 'America/New_York').time).toBe('01:30');
    expect(zonedParts(shifted.proposedStartAt, 'America/New_York').time).toBe(
      '01:30',
    );
    expect(shifted.proposedStartAt.toISOString()).not.toBe(start.toISOString());
  });

  it('treats a cleaning buffer as part of the reserved time', () => {
    const left = {
      start: new Date('2027-06-14T14:00:00.000Z'),
      end: new Date('2027-06-14T15:00:00.000Z'),
      bufferMinutes: 15,
    };
    expect(
      windowsConflict(left, {
        start: new Date('2027-06-14T15:10:00.000Z'),
        end: new Date('2027-06-14T16:10:00.000Z'),
        bufferMinutes: 15,
      }),
    ).toBe(true);
    expect(
      windowsConflict(left, {
        start: new Date('2027-06-14T15:20:00.000Z'),
        end: new Date('2027-06-14T16:20:00.000Z'),
        bufferMinutes: 15,
      }),
    ).toBe(false);
  });

  it('allows a proposal that overlaps only its own original appointment', () => {
    const original = {
      start: new Date('2027-06-14T14:00:00.000Z'),
      end: new Date('2027-06-14T15:00:00.000Z'),
      bufferMinutes: 15,
    };
    const proposed = {
      start: new Date('2027-06-14T14:30:00.000Z'),
      end: new Date('2027-06-14T15:30:00.000Z'),
      bufferMinutes: 15,
    };
    expect(windowsConflict(original, proposed)).toBe(true);
  });

  it('expires no later than the proposed start', () => {
    const now = new Date('2027-06-14T12:00:00.000Z');
    const soon = requestExpiry(now, new Date('2027-06-14T14:15:00.000Z'), 24);
    expect(soon.toISOString()).toBe('2027-06-14T14:15:00.000Z');
    const later = requestExpiry(now, new Date('2027-06-20T18:00:00.000Z'), 24);
    expect(later.toISOString()).toBe('2027-06-15T12:00:00.000Z');
  });

  it('rejects a proposed start that is now or already past', () => {
    const now = new Date('2027-06-14T14:16:00.000Z');
    expect(
      proposedStartHasPassed(new Date('2027-06-14T14:15:00.000Z'), now),
    ).toBe(true);
    expect(proposedStartHasPassed(now, now)).toBe(true);
    expect(
      proposedStartHasPassed(new Date('2027-06-14T14:30:00.000Z'), now),
    ).toBe(false);
  });

  it('waives cancellation only for a later delay that meets the threshold', () => {
    expect(qualifiesForPenaltyWaiver(10, 10)).toBe(true);
    expect(qualifiesForPenaltyWaiver(45, 10)).toBe(true);
    expect(qualifiesForPenaltyWaiver(-45, 10)).toBe(false);
    expect(qualifiesForPenaltyWaiver(-10, 10)).toBe(false);
    expect(qualifiesForPenaltyWaiver(5, 10)).toBe(false);
  });

  it('shields a no-show for a later delay that was open at the original start', () => {
    const start = new Date('2027-06-14T14:00:00.000Z');
    const base = {
      delayMinutes: 15,
      createdAt: new Date('2027-06-14T13:00:00.000Z'),
      respondedAt: null,
      status: 'PENDING',
      originalStartAt: start,
    };
    expect(shieldsNoShow(base)).toBe(true);
    expect(
      shieldsNoShow({
        ...base,
        status: 'EXPIRED',
        respondedAt: new Date('2027-06-14T14:15:00.000Z'),
      }),
    ).toBe(true);
    expect(
      shieldsNoShow({
        ...base,
        status: 'WITHDRAWN',
        respondedAt: new Date('2027-06-14T14:05:00.000Z'),
      }),
    ).toBe(true);
    expect(
      shieldsNoShow({
        ...base,
        status: 'DECLINED',
        respondedAt: new Date('2027-06-14T14:20:00.000Z'),
      }),
    ).toBe(true);
    expect(
      shieldsNoShow({
        ...base,
        status: 'WITHDRAWN',
        respondedAt: new Date('2027-06-14T13:30:00.000Z'),
      }),
    ).toBe(false);
    expect(shieldsNoShow({ ...base, delayMinutes: -30 })).toBe(false);
    expect(
      shieldsNoShow({
        ...base,
        delayMinutes: -30,
        status: 'DECLINED',
        respondedAt: new Date('2027-06-14T14:20:00.000Z'),
      }),
    ).toBe(false);
  });

  const now = new Date('2027-06-14T15:00:00.000Z');
  const future = {
    startAt: new Date('2027-06-14T16:00:00.000Z'),
    endAt: new Date('2027-06-14T17:00:00.000Z'),
    checkedIn: false,
    now,
  };

  it('defines which appointments can receive a proposal', () => {
    expect(
      changeBlock({ ...future, status: AppointmentStatus.CONFIRMED }),
    ).toBeNull();
    expect(
      changeBlock({
        status: AppointmentStatus.CONFIRMED,
        startAt: new Date('2027-06-14T14:30:00.000Z'),
        endAt: new Date('2027-06-14T16:00:00.000Z'),
        checkedIn: false,
        now,
      }),
    ).toBeNull();
    expect(
      changeBlock({ ...future, status: AppointmentStatus.CHECKED_IN }),
    ).toMatch(/checked in/);
    expect(
      changeBlock({ ...future, status: AppointmentStatus.CANCELLED }),
    ).toMatch(/cancelled/);
    expect(
      changeBlock({ ...future, status: AppointmentStatus.COMPLETED }),
    ).toMatch(/complete/);
    expect(
      changeBlock({
        status: AppointmentStatus.CONFIRMED,
        startAt: new Date('2027-06-14T13:00:00.000Z'),
        endAt: new Date('2027-06-14T14:00:00.000Z'),
        checkedIn: false,
        now,
      }),
    ).toMatch(/already ended/);
  });
});
