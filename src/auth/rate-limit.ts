import { HttpException, Injectable } from '@nestjs/common';

type Bucket = 'signin' | 'recovery' | 'mfa-recovery' | 'reschedule';

@Injectable()
export class RequestRateLimiter {
  private readonly hits = new Map<string, number[]>();

  consume(bucket: Bucket, key: string, now = Date.now()): void {
    const rule = ruleFor(bucket);
    const mapKey = `${bucket}:${key}`;
    const recent = (this.hits.get(mapKey) ?? []).filter(
      (at) => now - at < rule.windowMs,
    );
    if (recent.length >= rule.max) {
      this.hits.set(mapKey, recent);
      throw new HttpException('Too many requests', 429);
    }
    recent.push(now);
    this.hits.set(mapKey, recent);
  }
}

export function ruleFor(
  bucket: Bucket,
  env: NodeJS.ProcessEnv = process.env,
): { max: number; windowMs: number } {
  const windowMs = positiveInt(env.AUTH_RATE_WINDOW_MS, 15 * 60 * 1000);
  if (bucket === 'signin') {
    return { max: positiveInt(env.AUTH_SIGNIN_MAX, 30), windowMs };
  }
  if (bucket === 'mfa-recovery') {
    return { max: positiveInt(env.AUTH_MFA_RECOVERY_MAX, 8), windowMs };
  }
  if (bucket === 'reschedule') {
    return { max: positiveInt(env.RESCHEDULE_RATE_MAX, 30), windowMs };
  }
  return { max: positiveInt(env.AUTH_RECOVERY_MAX, 8), windowMs };
}

function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return parsed;
}

export function clientAddress(
  forwarded: string | undefined,
  ip: string,
): string {
  return ip || forwarded?.split(',')[0]?.trim() || 'unknown';
}
