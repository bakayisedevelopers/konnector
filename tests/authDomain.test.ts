import { describe, expect, it } from 'vitest';
import { resolveKonnectorAuthDomain } from '../src/lib/authDomain';

describe('Konnector Firebase Auth domain', () => {
  it('uses the Firebase OAuth callback registered for Konnector on every host', () => {
    expect(resolveKonnectorAuthDomain('konnector.bakayise.com')).toBe('bakayise-konnector.firebaseapp.com');
    expect(resolveKonnectorAuthDomain('admin.konnector.bakayise.com')).toBe('bakayise-konnector.firebaseapp.com');
    expect(resolveKonnectorAuthDomain('localhost')).toBe('bakayise-konnector.firebaseapp.com');
  });
});
