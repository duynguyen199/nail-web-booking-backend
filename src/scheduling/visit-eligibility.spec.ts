import { AppointmentStatus } from 'generated/prisma';
import { readSchedulingPolicy } from './policy';
import { referenceUploadBlock, visitEligibility } from './visit-eligibility';

describe('check-in eligibility', () => {
  const policy = readSchedulingPolicy({
    CHECKIN_EARLY_MINUTES: '30',
    LATE_THRESHOLD_MIN: '10',
    CANCELLATION_NOTICE_HOURS: '24',
    RESCHEDULE_NOTICE_HOURS: '24',
    RESCHEDULE_LIMIT: '3',
    DELAY_WAIVER_MINUTES: '10',
  });
  const startAt = new Date('2027-06-01T15:00:00.000Z');
  const base = {
    status: AppointmentStatus.CONFIRMED,
    startAt,
    role: 'CLIENT' as const,
    timeZone: 'America/New_York',
    policy,
    noticeWaived: false,
    rescheduleCount: 0,
  };

  it('opens at the early window and stays open at the closing instant', () => {
    const opens = new Date(startAt.getTime() - 30 * 60_000);
    const closes = new Date(startAt.getTime() + 10 * 60_000);
    const before = visitEligibility({
      ...base,
      now: new Date(opens.getTime() - 1),
    });
    expect(before.canCheckIn).toBe(false);
    expect(before.checkInUnavailableReason).toBe('Check-in is not open yet');
    expect(before.checkInOpensAt).toBe(opens.toISOString());
    expect(before.checkInClosesAt).toBe(closes.toISOString());
    expect(before.technicianTimeZone).toBe('America/New_York');

    const atOpen = visitEligibility({ ...base, now: opens });
    expect(atOpen.canCheckIn).toBe(true);
    expect(atOpen.checkInUnavailableReason).toBeNull();

    const during = visitEligibility({
      ...base,
      now: new Date(startAt.getTime() - 5 * 60_000),
    });
    expect(during.canCheckIn).toBe(true);

    const atClose = visitEligibility({ ...base, now: closes });
    expect(atClose.canCheckIn).toBe(true);

    const after = visitEligibility({
      ...base,
      now: new Date(closes.getTime() + 1),
    });
    expect(after.canCheckIn).toBe(false);
    expect(after.checkInUnavailableReason).toBe('Check-in has closed');
  });

  it('rejects a second check-in and a visit that is not confirmed', () => {
    const now = new Date(startAt.getTime() - 5 * 60_000);
    expect(
      visitEligibility({
        ...base,
        status: AppointmentStatus.CHECKED_IN,
        now,
      }).checkInUnavailableReason,
    ).toBe('This appointment is already checked in');
    expect(
      visitEligibility({
        ...base,
        status: AppointmentStatus.PENDING,
        now,
      }).canCheckIn,
    ).toBe(false);
  });

  it('waives the client notice only for a qualifying pending delay', () => {
    const inside = new Date(startAt.getTime() - 2 * 3_600_000);
    const blocked = visitEligibility({ ...base, now: inside });
    expect(blocked.canCancel).toBe(false);
    expect(blocked.canReschedule).toBe(false);
    const waived = visitEligibility({
      ...base,
      now: inside,
      noticeWaived: true,
    });
    expect(waived.canCancel).toBe(true);
    expect(waived.canReschedule).toBe(true);
    expect(waived.cancellationNoticeWaived).toBe(true);
    expect(waived.rescheduleNoticeWaived).toBe(true);
  });

  it('keeps a technician from moving a confirmed visit directly', () => {
    const result = visitEligibility({
      ...base,
      role: 'NAIL_TECH',
      now: new Date(startAt.getTime() - 48 * 3_600_000),
    });
    expect(result.canReschedule).toBe(false);
    expect(result.rescheduleUnavailableReason).toContain(
      'until the client accepts',
    );
  });
});

describe('reference upload eligibility', () => {
  it('blocks historical and closed visits', () => {
    expect(referenceUploadBlock('CANCELLED')).toContain('cancelled');
    expect(referenceUploadBlock('COMPLETED')).toContain('completed');
    expect(referenceUploadBlock('DENIED')).toContain('declined');
    expect(referenceUploadBlock('NO_SHOW')).toContain('no-show');
    expect(referenceUploadBlock('RESCHEDULED')).toContain('earlier');
    expect(referenceUploadBlock('CONFIRMED')).toBeNull();
    expect(referenceUploadBlock('PENDING')).toBeNull();
  });
});
