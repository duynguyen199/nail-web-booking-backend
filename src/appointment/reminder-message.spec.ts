import { readSchedulingPolicy } from 'src/scheduling/policy';
import { bullJobId } from 'src/queue/job-dispatch';
import {
  clientAppointmentPath,
  formatVisitTime,
  reminderMessage,
} from './reminder-message';

describe('reminder messages', () => {
  const start = new Date('2026-12-18T15:00:00.000Z');

  it('formats the same instant in the studio time zone', () => {
    const ny = formatVisitTime(start, 'America/New_York');
    const la = formatVisitTime(start, 'America/Los_Angeles');
    const utc = formatVisitTime(start, 'UTC');
    expect(ny).toContain('10:00');
    expect(ny).toContain('America/New_York');
    expect(la).toContain('07:00');
    expect(la).toContain('America/Los_Angeles');
    expect(utc).toContain('15:00');
    expect(utc).toContain('UTC');
    expect(ny).not.toBe(la);
    expect(ny).not.toContain('T15:00:00.000Z');
  });

  it('links the reminder to the client visit route', () => {
    const message = reminderMessage({
      appointmentId: '11111111-1111-4111-8111-111111111111',
      startAt: start,
      timeZone: 'America/Chicago',
      frontendUrl: 'https://studio.example/',
    });
    expect(message).toContain(
      'https://studio.example/client/appointments/11111111-1111-4111-8111-111111111111',
    );
    expect(message).toContain('09:00');
    expect(message).toContain('America/Chicago');
    expect(message).not.toContain('/checkin/');
    expect(clientAppointmentPath('abc')).toBe('/client/appointments/abc');
  });
});

describe('queue job ids', () => {
  it('keeps a deterministic id BullMQ can store', () => {
    const key =
      'reminder:11111111-1111-4111-8111-111111111111:2026-12-18T15:00:00.000Z';
    const id = bullJobId(key);
    expect(id).toBe(
      'reminder-11111111-1111-4111-8111-111111111111-2026-12-18T15-00-00.000Z',
    );
    expect(id.includes(':')).toBe(false);
    expect(bullJobId(key)).toBe(id);
    expect(
      bullJobId(
        'auto-cancel:11111111-1111-4111-8111-111111111111:2026-12-18T15:00:00.000Z',
      ).startsWith('auto-cancel-11111111-1111-4111-8111-111111111111-'),
    ).toBe(true);
  });
});

describe('scheduling policy defaults', () => {
  it('uses a 24 hour reschedule notice unless configured', () => {
    expect(readSchedulingPolicy({}).rescheduleNoticeHours).toBe(24);
    expect(readSchedulingPolicy({}).cancellationNoticeHours).toBe(24);
    expect(readSchedulingPolicy({}).delayWaiverMinutes).toBe(10);
  });
});
