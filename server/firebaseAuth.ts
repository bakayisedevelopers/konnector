import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

let initialized = false;

function ensureFirebaseAuthApp(): void {
  if (initialized) return;
  if (!getApps().length) {
    initializeApp({ projectId: 'bakayise-konnector' });
  } else {
    getApp();
  }
  initialized = true;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  decoded: DecodedIdToken;
}

export async function verifyBearerFirebaseToken(authHeader?: string): Promise<VerifiedFirebaseUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token || token.startsWith('kn_')) {
    return null;
  }
  ensureFirebaseAuthApp();
  try {
    const decoded = await getAuth().verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email || null,
      emailVerified: Boolean(decoded.email_verified),
      name: typeof decoded.name === 'string' ? decoded.name : null,
      decoded,
    };
  } catch {
    return null;
  }
}

export function isSuperAdminEmail(email?: string | null, emailVerified?: boolean): boolean {
  if (!email || !emailVerified) return false;
  const configured = new Set([
    'developer.obie@gmail.com',
    'bakayise.developers@gmail.com',
    ...(process.env.SUPER_ADMIN_EMAILS || '').split(','),
  ].map((entry) => entry.trim().toLowerCase()).filter(Boolean));
  return configured.has(email.trim().toLowerCase());
}
