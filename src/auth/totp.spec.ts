import { totpCode, verifyTotp } from './totp';

describe('authenticator codes', () => {
  it('accepts the current code and rejects a wrong one', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    const now = 59_000;
    expect(totpCode(secret, now)).toBe('287082');
    expect(verifyTotp(secret, '287082', now)).toBe(true);
    expect(verifyTotp(secret, '000000', now)).toBe(false);
    expect(verifyTotp(secret, '28708', now)).toBe(false);
  });
});
