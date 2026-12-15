import { describe, expect, it } from 'vitest';
import { getFriendlyFirebaseAuthError } from '../src/lib/authErrors.ts';

describe('Firebase Auth error messages', () => {
  it('explains the local browser storage cause of Auth DB_TIMEOUT without exposing SDK internals', () => {
    expect(getFriendlyFirebaseAuthError({ code: 'auth/internal-error', message: 'Firebase: DB_TIMEOUT (auth/internal-error).' }, 'Sign-in failed.'))
      .toMatch(/Sign-in storage timed out in this browser/);
  });

  it('preserves regular Firebase Auth errors', () => {
    expect(getFriendlyFirebaseAuthError({ code: 'auth/wrong-password', message: 'Wrong password.' }, 'Sign-in failed.')).toBe('Wrong password.');
  });

  it('uses the fallback for non-Error values', () => {
    expect(getFriendlyFirebaseAuthError(null, 'Sign-in failed.')).toBe('Sign-in failed.');
  });
});
