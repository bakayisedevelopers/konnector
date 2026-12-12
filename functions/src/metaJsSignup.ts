import crypto from 'node:crypto';

export function createSignupState(): { state: string; stateHash: string } {
  const state = crypto.randomBytes(32).toString('base64url');
  return { state, stateHash: crypto.createHash('sha256').update(state).digest('hex') };
}

export function hashSignupState(state: string): string {
  if (typeof state !== 'string' || state.length < 32 || state.length > 256) throw new Error('Invalid signup state');
  return crypto.createHash('sha256').update(state).digest('hex');
}

export function validateSignupIdentifiers(input: unknown): { wabaId: string; phoneNumberId: string; businessId?: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Missing Embedded Signup account information');
  const data = input as Record<string, unknown>;
  const wabaId = typeof data.wabaId === 'string' ? data.wabaId : '';
  const phoneNumberId = typeof data.phoneNumberId === 'string' ? data.phoneNumberId : '';
  const businessId = typeof data.businessId === 'string' ? data.businessId : undefined;
  if (!/^\d{1,64}$/.test(wabaId) || !/^\d{1,64}$/.test(phoneNumberId) || (businessId && !/^\d{1,64}$/.test(businessId))) {
    throw new Error('Invalid Embedded Signup account information');
  }
  return { wabaId, phoneNumberId, ...(businessId ? { businessId } : {}) };
}

export function signupStateIsUsable(session: { status?: unknown; expiresAt?: { toMillis?: () => number } }, now = Date.now()): boolean {
  const expiresAt = session.expiresAt && typeof session.expiresAt.toMillis === 'function' ? session.expiresAt.toMillis() : 0;
  return session.status === 'pending' && expiresAt > now;
}

export async function exchangeEmbeddedSignupCode(
  appId: string,
  appSecret: string,
  code: string,
  redirectUri: string,
  apiVersion: string,
  request: typeof fetch = fetch,
): Promise<string> {
  if (!/^\d{5,32}$/.test(appId) || !appSecret || typeof code !== 'string' || code.length < 8 || code.length > 4096 ||
      !/^v\d+\.\d+$/.test(apiVersion) || !/^https:\/\//.test(redirectUri)) throw new Error('Invalid Embedded Signup code exchange configuration');
  const url = new URL(`https://graph.facebook.com/${apiVersion}/oauth/access_token`);
  url.searchParams.set('client_id', appId);
  url.searchParams.set('client_secret', appSecret);
  url.searchParams.set('code', code);
  url.searchParams.set('redirect_uri', redirectUri);
  const response = await request(url, { method: 'GET', headers: { Accept: 'application/json' } });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok || typeof payload.access_token !== 'string' || payload.access_token.length < 20) {
    throw new Error('Meta authorization code exchange failed');
  }
  return payload.access_token;
}
