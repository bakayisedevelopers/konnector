import { describe, expect, it } from 'vitest';
import { needsLegacyAccountEmailVerification } from '../src/lib/bakayiseVerificationUi.ts';

describe('Bakayise identity verification UI', () => {
  it('does not ask a broker-linked, email-less product session to verify a product email', () => {
    const brokerSession = { email: null, emailVerified: false, providerData: [] } as never;
    expect(needsLegacyAccountEmailVerification(brokerSession, true)).toBe(false);
  });

  it('still requires verification for an unverified legacy email account', () => {
    const legacyEmailUser = {
      email: 'legacy@bakayise.com', emailVerified: false, providerData: [{ providerId: 'password' }],
    } as never;
    expect(needsLegacyAccountEmailVerification(legacyEmailUser, false)).toBe(true);
  });

  it('does not require a product email verification for Google legacy accounts', () => {
    const googleUser = {
      email: 'google@bakayise.com', emailVerified: false, providerData: [{ providerId: 'google.com' }],
    } as never;
    expect(needsLegacyAccountEmailVerification(googleUser, false)).toBe(false);
  });
});
