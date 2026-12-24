import crypto from 'node:crypto';

export const META_EMBEDDED_SIGNUP_MESSAGE_ORIGIN = 'https://www.facebook.com';
export type EmbeddedSignupConnectionMethod = 'standard_cloud_api' | 'whatsapp_business_app_coexistence';
export const META_COEXISTENCE_FINISH_EVENT = 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';
export type EmbeddedSignupStatus =
  | 'awaiting_authorization' | 'processing' | 'awaiting_phone_selection' | 'registering_number'
  | 'configuring_webhooks' | 'connected' | 'action_required' | 'failed'
  | 'authorization_expired' | 'cancelled' | 'disconnected';

export function createSignupState(): { state: string; stateHash: string } {
  const state = crypto.randomBytes(32).toString('base64url');
  return { state, stateHash: crypto.createHash('sha256').update(state).digest('hex') };
}

export function hashSignupState(state: string): string {
  if (typeof state !== 'string' || state.length < 32 || state.length > 256) throw new Error('Invalid signup state');
  return crypto.createHash('sha256').update(state).digest('hex');
}

/** Meta SDK event data uses snake_case. Accept camelCase only for old server-side callers. */
export function validateSignupIdentifiers(input: unknown): { wabaId: string; phoneNumberId?: string; businessId?: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Missing Embedded Signup account information');
  const data = input as Record<string, unknown>;
  const wabaId = typeof data.waba_id === 'string' ? data.waba_id : typeof data.wabaId === 'string' ? data.wabaId : '';
  const phoneNumberId = typeof data.phone_number_id === 'string' ? data.phone_number_id : typeof data.phoneNumberId === 'string' ? data.phoneNumberId : undefined;
  const businessId = typeof data.business_id === 'string' ? data.business_id : typeof data.businessId === 'string' ? data.businessId : undefined;
  const wabaIds = Array.isArray(data.waba_ids) ? data.waba_ids.filter((value): value is string => typeof value === 'string') : [];
  if (!/^\d{1,64}$/.test(wabaId) || (phoneNumberId && !/^\d{1,64}$/.test(phoneNumberId)) || (businessId && !/^\d{1,64}$/.test(businessId))) {
    throw new Error('Invalid Embedded Signup account information');
  }
  if (wabaIds.length > 1 || (wabaIds.length === 1 && wabaIds[0] !== wabaId)) throw new Error('Multiple WhatsApp accounts require additional onboarding review.');
  return { wabaId, ...(phoneNumberId ? { phoneNumberId } : {}), ...(businessId ? { businessId } : {}) };
}

export type EmbeddedSignupMessage =
  | { kind: 'finished'; account: ReturnType<typeof validateSignupIdentifiers>; event: 'FINISH' | typeof META_COEXISTENCE_FINISH_EVENT }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string }
  | { kind: 'unsupported'; message: string };

/** Accept only the documented Meta origin and WhatsApp signup message envelope. */
export function parseEmbeddedSignupMessage(origin: string, rawData: unknown): EmbeddedSignupMessage | null {
  if (origin !== META_EMBEDDED_SIGNUP_MESSAGE_ORIGIN) return null;
  let parsed: unknown = rawData;
  if (typeof rawData === 'string') {
    try { parsed = JSON.parse(rawData); } catch { return null; }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const message = parsed as Record<string, unknown>;
  if (message.type !== 'WA_EMBEDDED_SIGNUP' || typeof message.event !== 'string') return null;
  if (message.event === 'CANCEL') return { kind: 'cancelled' };
  if (message.event === 'ERROR') {
    const data = message.data && typeof message.data === 'object' ? message.data as Record<string, unknown> : {};
    return { kind: 'error', message: typeof data.error_message === 'string' ? data.error_message.slice(0, 200) : 'Meta signup could not be completed.' };
  }
  if (message.event !== 'FINISH' && message.event !== META_COEXISTENCE_FINISH_EVENT) return null;
  try { return { kind: 'finished', event: message.event, account: validateSignupIdentifiers(message.data) }; }
  catch { return { kind: 'error', message: 'Meta completed signup without valid business account identifiers.' }; }
}

export function embeddedSignupEventMatchesMethod(
  event: unknown,
  method: unknown,
): boolean {
  if (method === 'whatsapp_business_app_coexistence') return event === META_COEXISTENCE_FINISH_EVENT;
  return (method === undefined || method === null || method === 'standard_cloud_api') && event === 'FINISH';
}

export function isMetaCoexistencePhoneReady(phone: { is_on_biz_app?: unknown; platform_type?: unknown }): boolean {
  return phone.is_on_biz_app === true && String(phone.platform_type || '').toUpperCase() === 'CLOUD_API';
}

export function canStartCoexistenceSync(status: unknown): boolean {
  return status === undefined || status === null || status === '' || status === 'not_requested';
}

export function signupStateIsUsable(session: { status?: unknown; expiresAt?: { toMillis?: () => number } }, now = Date.now()): boolean {
  const expiresAt = session.expiresAt && typeof session.expiresAt.toMillis === 'function' ? session.expiresAt.toMillis() : 0;
  return session.status === 'awaiting_authorization' && expiresAt > now;
}

export function validateRegistrationPin(value: unknown): string {
  const pin = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{6}$/.test(pin)) throw new Error('Enter the six-digit WhatsApp two-step verification PIN.');
  return pin;
}

export function normalizeEmbeddedSignupMode(value: unknown): 'disabled' | 'internal_testing' | 'production' {
  return value === 'internal_testing' || value === 'production' ? value : 'disabled';
}

export function isEmbeddedSignupTestWorkspace(workspace: Record<string, unknown>): boolean {
  return workspace.isReviewWorkspace === true && workspace.environmentMode === 'test' && workspace.status === 'active' && workspace.deletionStatus !== 'deletion_requested';
}

export function hasRequiredEmbeddedSignupScopes(scopes: unknown): boolean {
  const granted = new Set(Array.isArray(scopes) ? scopes.filter((item): item is string => typeof item === 'string') : []);
  return granted.has('whatsapp_business_messaging') && granted.has('whatsapp_business_management');
}

export function validateEmbeddedSignupTokenInfo(
  tokenInfo: unknown,
  expectedAppId: string,
  now = Date.now(),
): { scopes: string[]; expiresAtSeconds: number; dataAccessExpiresAtSeconds: number } {
  if (!tokenInfo || typeof tokenInfo !== 'object' || Array.isArray(tokenInfo)) throw new Error('Meta token diagnostic response is invalid');
  const info = tokenInfo as Record<string, unknown>;
  const scopes = [
    ...(Array.isArray(info.scopes) ? info.scopes : []),
    ...(Array.isArray(info.granular_scopes) ? info.granular_scopes.flatMap((item) => item && typeof item === 'object' ? [String((item as Record<string, unknown>).scope || '')] : []) : []),
  ].filter((item): item is string => typeof item === 'string');
  const expiresAtSeconds = typeof info.expires_at === 'number' && Number.isFinite(info.expires_at) ? info.expires_at : 0;
  const dataAccessExpiresAtSeconds = typeof info.data_access_expires_at === 'number' && Number.isFinite(info.data_access_expires_at) ? info.data_access_expires_at : 0;
  if (info.is_valid !== true || typeof expectedAppId !== 'string' || String(info.app_id || '') !== expectedAppId ||
      !hasRequiredEmbeddedSignupScopes(scopes) || (expiresAtSeconds > 0 && expiresAtSeconds * 1000 <= now) ||
      (dataAccessExpiresAtSeconds > 0 && dataAccessExpiresAtSeconds * 1000 <= now)) {
    throw new Error('Meta token app, permission or expiry validation failed');
  }
  return { scopes, expiresAtSeconds, dataAccessExpiresAtSeconds };
}

export function metaPhoneRegistrationAction(
  phone: { status?: unknown; code_verification_status?: unknown },
  registrationAlreadyRequested = false,
): 'ready' | 'register_number' | 'registration_pending' | 'number_verification_required' {
  const status = String(phone.status || '').toUpperCase();
  const verification = String(phone.code_verification_status || '').toUpperCase();
  if (status === 'CONNECTED' && verification === 'VERIFIED') return 'ready';
  if (verification === 'VERIFIED' && ['PENDING', 'UNVERIFIED'].includes(status)) return registrationAlreadyRequested ? 'registration_pending' : 'register_number';
  return 'number_verification_required';
}

export function uniqueMetaAssetWorkspace(integrations: Array<{ workspaceId: string; integrationId: string }>): string | null {
  const workspaceIds = [...new Set(integrations.map((item) => item.workspaceId).filter(Boolean))];
  return workspaceIds.length === 1 && integrations.length > 0 ? workspaceIds[0] : null;
}

export function metaPhoneBindingConflicts(
  binding: { status?: unknown; workspaceId?: unknown; integrationId?: unknown; stateHash?: unknown; expiresAt?: number | null },
  desired: { workspaceId: string; integrationId: string; stateHash: string },
  now = Date.now(),
): boolean {
  const activeConflict = binding.status === 'active' && (binding.workspaceId !== desired.workspaceId || binding.integrationId !== desired.integrationId);
  const reserved = binding.status === 'reserved' && Number(binding.expiresAt || 0) > now;
  const reservedConflict = reserved && (binding.workspaceId !== desired.workspaceId || binding.integrationId !== desired.integrationId || binding.stateHash !== desired.stateHash);
  return activeConflict || reservedConflict;
}

export function metaWabaBindingConflicts(
  binding: { status?: unknown; workspaceId?: unknown; expiresAt?: number | null },
  desiredWorkspaceId: string,
  now = Date.now(),
): boolean {
  const activeConflict = binding.status === 'active' && binding.workspaceId !== desiredWorkspaceId;
  const reservedConflict = binding.status === 'reserved' && Number(binding.expiresAt || 0) > now && binding.workspaceId !== desiredWorkspaceId;
  return activeConflict || reservedConflict;
}

export function isActiveMetaPhoneBindingFor(
  binding: { status?: unknown; workspaceId?: unknown; integrationId?: unknown },
  workspaceId: string,
  integrationId: string,
): boolean {
  return binding.status === 'active' && binding.workspaceId === workspaceId && binding.integrationId === integrationId;
}

export function shouldPreserveExistingEmbeddedIntegration(
  integration: { onboardingMethod?: unknown; status?: unknown; hasStoredCredentials?: unknown },
): boolean {
  return integration.onboardingMethod === 'embedded_signup' && integration.status === 'connected' && integration.hasStoredCredentials === true;
}

export function graphVersionOrDefault(value: unknown, fallback = 'v27.0'): string {
  return typeof value === 'string' && /^v\d+\.\d+$/.test(value) ? value : fallback;
}

export function embeddedSignupGraphVersion(value: unknown): string {
  return graphVersionOrDefault(value, 'v27.0');
}

export async function exchangeEmbeddedSignupCode(
  appId: string,
  appSecret: string,
  code: string,
  apiVersion: string,
  request: typeof fetch = fetch,
): Promise<{ accessToken: string; expiresInSeconds: number | null }> {
  if (!/^\d{5,32}$/.test(appId) || !appSecret || typeof code !== 'string' || code.length < 8 || code.length > 4096 ||
      !/^v\d+\.\d+$/.test(apiVersion)) throw new Error('Invalid Embedded Signup code exchange configuration');
  // JavaScript SDK Embedded Signup authorization codes are exchanged server-side without
  // a redirect URI. The hosted callback is a separate flow and must never be used here.
  const url = new URL(`https://graph.facebook.com/${apiVersion}/oauth/access_token`);
  url.searchParams.set('client_id', appId);
  url.searchParams.set('client_secret', appSecret);
  url.searchParams.set('code', code);
  const response = await request(url, { method: 'GET', headers: { Accept: 'application/json' } });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok || typeof payload.access_token !== 'string' || payload.access_token.length < 20) {
    throw new Error('Meta authorization code exchange failed');
  }
  return {
    accessToken: payload.access_token,
    expiresInSeconds: typeof payload.expires_in === 'number' && Number.isFinite(payload.expires_in) ? payload.expires_in : null,
  };
}
