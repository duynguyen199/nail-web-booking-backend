import {
  ActionRateLimiter,
  delayRequestBlock,
  proposedWindow,
  proposalsConflict,
  requestExpiry,
} from './reschedule-request';

describe('reschedule request rules', () => {
  const start = new Date('2026-12-21T14:00:00.000Z');

  it('shifts a confirmed visit by a preset delay and keeps the duration', () => {
    const window = proposedWindow(start, 80, { delayMinutes: 45 });
    expect(window.delayMinutes).toBe(45);
    expect(window.start.toISOString()).toBe('2026-12-21T14:45:00.000Z');
    expect(window.end.toISOString()).toBe('2026-12-21T16:05:00.000Z');
  });

  it('keeps a 60 minute duration across the spring-forward hour', () => {
    const easternNine = new Date('2027-03-15T13:00:00.000Z');
    const window = proposedWindow(easternNine, 60, { delayMinutes: 60 });
    expect(window.start.toISOString()).toBe('2027-03-15T14:00:00.000Z');
    expect(window.end.toISOString()).toBe('2027-03-15T15:00:00.000Z');
  });

  it('rejects a delay that does not match the proposed time', () => {
    expect(() =>
      proposedWindow(start, 60, {
        delayMinutes: 30,
        proposedStartAt: new Date('2026-12-21T16:00:00.000Z'),
      }),
    ).toThrow('does not match');
  });

  it('expires at the original start when that is sooner than the request window', () => {
    const created = new Date('2026-12-21T12:00:00.000Z');
    expect(requestExpiry(created, start, 24).toISOString()).toBe(
      start.toISOString(),
    );
  });

  it('blocks checked-in, cancelled, completed, and started visits', () => {
    expect(
      delayRequestBlock(
        'CHECKED_IN',
        start,
        new Date('2026-12-20T00:00:00.000Z'),
      ),
    ).toMatch(/checked-in/);
    expect(delayRequestBlock('CANCELLED', start, start)).toMatch(/cancelled/);
    expect(delayRequestBlock('COMPLETED', start, start)).toMatch(/completed/);
    expect(delayRequestBlock('CONFIRMED', start, start)).toMatch(
      /already started/,
    );
    expect(
      delayRequestBlock(
        'CONFIRMED',
        start,
        new Date('2026-12-20T00:00:00.000Z'),
      ),
    ).toBeNull();
  });

  it('treats overlapping proposals as a conflict once cleaning buffers are included', () => {
    const first = proposedWindow(start, 60, { delayMinutes: 30 });
    const second = proposedWindow(new Date('2026-12-21T15:00:00.000Z'), 60, {
      delayMinutes: 15,
    });
    expect(
      proposalsConflict(
        first.start,
        first.end,
        15,
        second.start,
        second.end,
        15,
      ),
    ).toBe(true);
  });

  it('allows one in-flight request and then another after the window', () => {
    const limiter = new ActionRateLimiter();
    expect(limiter.consume('tech', 1, 1_000, 0)).toBe(true);
    expect(limiter.consume('tech', 1, 1_000, 10)).toBe(false);
    expect(limiter.consume('tech', 1, 1_000, 1_001)).toBe(true);
  });
});
