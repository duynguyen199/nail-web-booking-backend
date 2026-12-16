export function adminMfaRequired(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.ADMIN_MFA_REQUIRED === 'true') return true;
  if (env.ADMIN_MFA_REQUIRED === 'false') return false;
  return env.NODE_ENV === 'production';
}
