import { InternalServerErrorException } from '@nestjs/common';

export interface AdminConfig {
  defaultLimit: number;
  maxLimit: number;
}

export function readAdminConfig(
  env: NodeJS.ProcessEnv = process.env,
): AdminConfig {
  const defaultLimit = positiveInt(env.ADMIN_DEFAULT_PAGE_LIMIT, 20);
  const maxLimit = positiveInt(env.ADMIN_MAX_PAGE_LIMIT, 100);
  return {
    defaultLimit: Math.min(defaultLimit, maxLimit),
    maxLimit: Math.max(maxLimit, 1),
  };
}

function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new InternalServerErrorException(
      'Admin page limits must be whole numbers greater than zero',
    );
  }
  return parsed;
}
