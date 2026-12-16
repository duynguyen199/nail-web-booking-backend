import { securityHeaders, swaggerEnabled } from './http-security';
import { publicErrorText } from './redact';

describe('production HTTP settings', () => {
  it('sends hardening headers and keeps Swagger off in production', () => {
    const headers = securityHeaders({ NODE_ENV: 'production' });
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['Strict-Transport-Security']).toContain('max-age');
    expect(swaggerEnabled({ NODE_ENV: 'production' })).toBe(false);
    expect(
      swaggerEnabled({ NODE_ENV: 'production', SWAGGER_ENABLED: 'true' }),
    ).toBe(true);
    expect(swaggerEnabled({ NODE_ENV: 'test' })).toBe(true);
  });

  it('does not echo a connection string from a startup failure', () => {
    expect(
      publicErrorText(
        new Error('connect postgresql://app:secret@db.internal:5432/nail'),
      ),
    ).toBe('Startup failed');
    expect(publicErrorText(new Error('Port is already in use'))).toBe(
      'Port is already in use',
    );
  });
});
