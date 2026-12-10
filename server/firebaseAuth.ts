import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

let initialized = false;

function ensureFirebaseAuthApp(): void {
  if (initialized) return;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  let projectId: string | undefined;
  if (fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string };
      if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
        projectId = parsed.projectId;
      }
    } catch {
      // Fallback to env projectId
    }
  }
  if (!getApps().length) {
    initializeApp(projectId ? { projectId } : {});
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
  const configured = (process.env.SUPER_ADMIN_EMAILS || 'developer.obie@gmail.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return configured.includes(email.toLowerCase());
}
