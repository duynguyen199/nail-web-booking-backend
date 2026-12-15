export interface AuthConfig {
  jwtSecret: string;
  accessTtlSeconds: number;
  refreshTtlDays: number;
  adminProvisionKey: string;
  appPublicUrl: string;
}

export function readAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
): AuthConfig {
  const jwtSecret = env.JWT_SECRET ?? '';
  if (jwtSecret.length < 16) {
    throw new Error(
      'JWT_SECRET must be set to a string of at least 16 characters',
    );
  }

  const accessTtlSeconds = Number(env.JWT_ACCESS_TTL_SECONDS ?? 900);
  if (!Number.isInteger(accessTtlSeconds) || accessTtlSeconds < 60) {
    throw new Error('JWT_ACCESS_TTL_SECONDS must be an integer of at least 60');
  }

  const refreshTtlDays = Number(env.JWT_REFRESH_TTL_DAYS ?? 30);
  if (
    !Number.isInteger(refreshTtlDays) ||
    refreshTtlDays < 1 ||
    refreshTtlDays > 365
  ) {
    throw new Error('JWT_REFRESH_TTL_DAYS must be an integer from 1 to 365');
  }

  const appPublicUrl = (env.APP_PUBLIC_URL ?? 'http://localhost:5173').replace(
    /\/$/,
    '',
  );

  return {
    jwtSecret,
    accessTtlSeconds,
    refreshTtlDays,
    adminProvisionKey: env.ADMIN_PROVISION_KEY ?? '',
    appPublicUrl,
  };
}
