import { afterEach, describe, expect, it } from 'vitest';
import { isSuperAdminEmail } from '../server/firebaseAuth.ts';

const originalSuperAdminEmails = process.env.SUPER_ADMIN_EMAILS;

afterEach(() => {
  if (originalSuperAdminEmails === undefined) delete process.env.SUPER_ADMIN_EMAILS;
  else process.env.SUPER_ADMIN_EMAILS = originalSuperAdminEmails;
});

describe('platform administrator email authorization', () => {
  it('recognizes the new verified administrator email', () => {
    expect(isSuperAdminEmail('bakayise.developers@gmail.com', true)).toBe(true);
  });

  it('preserves the existing administrator when a custom allowlist is configured', () => {
    process.env.SUPER_ADMIN_EMAILS = 'another-admin@example.com';
    expect(isSuperAdminEmail('developer.obie@gmail.com', true)).toBe(true);
    expect(isSuperAdminEmail('bakayise.developers@gmail.com', true)).toBe(true);
    expect(isSuperAdminEmail('another-admin@example.com', true)).toBe(true);
  });

  it('requires a verified email address', () => {
    expect(isSuperAdminEmail('bakayise.developers@gmail.com', false)).toBe(false);
    expect(isSuperAdminEmail('bakayise.developers@gmail.com', undefined)).toBe(false);
  });
});
