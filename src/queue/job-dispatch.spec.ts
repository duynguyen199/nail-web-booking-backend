import { retryDelayMs } from './job-dispatch';

describe('outbox retry delay', () => {
  it('retries the first failure immediately and then backs off', () => {
    expect(retryDelayMs(1)).toBe(0);
    expect(retryDelayMs(2)).toBe(1_000);
    expect(retryDelayMs(3)).toBe(2_000);
    expect(retryDelayMs(4)).toBe(4_000);
    expect(retryDelayMs(20)).toBe(15 * 60_000);
  });
});
