export type RuntimeConfig = {
  databaseUrl: string;
  redisUrl: string;
  allowedOrigins: string[];
  port: number;
};

export function readRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeConfig {
  const databaseUrl = required(env.DATABASE_URL, 'DATABASE_URL');
  const redisUrl = required(env.REDIS_URL, 'REDIS_URL');
  const jwtSecret = required(env.JWT_SECRET, 'JWT_SECRET');
  if (jwtSecret.length < 16) {
    throw new Error(
      'JWT_SECRET must be set to a string of at least 16 characters',
    );
  }
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  if (allowedOrigins.length === 0) {
    throw new Error(
      'ALLOWED_ORIGINS must list at least one origin, separated by commas',
    );
  }
  if (allowedOrigins.includes('*')) {
    throw new Error('ALLOWED_ORIGINS cannot be *');
  }
  const port = Number(env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535');
  }
  return { databaseUrl, redisUrl, allowedOrigins, port };
}

function required(value: string | undefined, name: string): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) throw new Error(`${name} is required`);
  return trimmed;
}
