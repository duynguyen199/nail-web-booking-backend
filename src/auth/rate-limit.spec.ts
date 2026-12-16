import { RequestRateLimiter } from './rate-limit';

describe('authentication rate limits', () => {
  const previousMax = process.env.AUTH_SIGNIN_MAX;
  const previousWindow = process.env.AUTH_RATE_WINDOW_MS;

  afterEach(() => {
    restore('AUTH_SIGNIN_MAX', previousMax);
    restore('AUTH_RATE_WINDOW_MS', previousWindow);
  });

  it('stops sign-in attempts after the configured maximum', () => {
    process.env.AUTH_SIGNIN_MAX = '2';
    process.env.AUTH_RATE_WINDOW_MS = '60000';
    const limiter = new RequestRateLimiter();
    limiter.consume('signin', '127.0.0.1', 1_000);
    limiter.consume('signin', '127.0.0.1', 1_000);
    expect(() => limiter.consume('signin', '127.0.0.1', 1_000)).toThrow(
      'Too many requests',
    );
    limiter.consume('signin', '127.0.0.1', 61_000);
  });
});

function restore(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
