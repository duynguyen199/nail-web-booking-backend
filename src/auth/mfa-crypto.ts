import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from 'crypto';

export function mfaKeyMaterial(env: NodeJS.ProcessEnv = process.env): string {
  const dedicated = env.MFA_ENCRYPTION_KEY?.trim();
  if (dedicated) return dedicated;
  const jwt = env.JWT_SECRET?.trim();
  if (!jwt) throw new Error('MFA_ENCRYPTION_KEY or JWT_SECRET is required');
  return jwt;
}

export function encryptSecret(plain: string, material: string): string {
  const key = scryptSync(material, 'nail-booking-mfa', 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plain, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted]
    .map((part) => part.toString('base64url'))
    .join('.');
}

export function decryptSecret(stored: string, material: string): string {
  const [ivText, tagText, bodyText] = stored.split('.');
  if (!ivText || !tagText || !bodyText) {
    throw new Error('Stored authenticator secret is unreadable');
  }
  const key = scryptSync(material, 'nail-booking-mfa', 32);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivText, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(bodyText, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
