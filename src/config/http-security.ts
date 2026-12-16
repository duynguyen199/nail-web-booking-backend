import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export function securityHeaders(
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'X-DNS-Prefetch-Control': 'off',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Cache-Control': 'no-store',
  };
  if (env.NODE_ENV === 'production') {
    headers['Strict-Transport-Security'] =
      'max-age=15552000; includeSubDomains';
  }
  return headers;
}

export function swaggerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.SWAGGER_ENABLED === 'false') return false;
  if (env.NODE_ENV === 'production') return env.SWAGGER_ENABLED === 'true';
  return true;
}

export function configureHttpSecurity(app: INestApplication): void {
  app.use((_req: Request, res: Response, next: NextFunction) => {
    for (const [name, value] of Object.entries(securityHeaders())) {
      res.setHeader(name, value);
    }
    next();
  });
}
