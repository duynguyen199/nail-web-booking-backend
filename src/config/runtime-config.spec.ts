import { readRuntimeConfig } from './runtime-config';

describe('runtime configuration', () => {
  const base = {
    DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/nail_booking',
    REDIS_URL: 'redis://127.0.0.1:6379',
    JWT_SECRET: 'a-long-enough-secret',
    ALLOWED_ORIGINS: 'https://booking.example, http://localhost:5173',
    PORT: '3001',
  };

  it('reads allowed origins from the environment', () => {
    expect(readRuntimeConfig(base).allowedOrigins).toEqual([
      'https://booking.example',
      'http://localhost:5173',
    ]);
  });

  it('rejects a wildcard origin and a missing database url', () => {
    expect(() => readRuntimeConfig({ ...base, ALLOWED_ORIGINS: '*' })).toThrow(
      'ALLOWED_ORIGINS cannot be *',
    );
    expect(() => readRuntimeConfig({ ...base, DATABASE_URL: '' })).toThrow(
      'DATABASE_URL is required',
    );
  });
});
