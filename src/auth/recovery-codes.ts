import { randomBytes } from 'crypto';
import { hashOpaqueToken } from './token.util';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const RECOVERY_CODE_COUNT = 8;

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    const bytes = randomBytes(10);
    let raw = '';
    for (let index = 0; index < 10; index += 1) {
      raw += ALPHABET[bytes[index] % ALPHABET.length];
    }
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

export function normalizeRecoveryCode(code: string): string {
  return code.replace(/-/g, '').trim().toUpperCase();
}

export function hashRecoveryCode(code: string): string {
  return hashOpaqueToken(normalizeRecoveryCode(code));
}
