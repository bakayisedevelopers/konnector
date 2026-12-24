import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { metaGraphRequest } from './metaTemplates.js';

export interface MetaWebhookChange {
  id: string;
  field: string;
  value: Record<string, unknown>;
  wabaId: string;
  phoneNumberId: string;
  /** Private Cloud Storage reference for oversized (typically history) webhook bodies. */
  payloadStoragePath?: string;
}

export function extractMetaChanges(payload: Record<string, unknown>): MetaWebhookChange[] {
  const events: MetaWebhookChange[] = [];
  if (!Array.isArray(payload.entry)) return events;
  for (const entryValue of payload.entry) {
    if (!entryValue || typeof entryValue !== 'object') continue;
    const entry = entryValue as Record<string, unknown>;
    const entryId = typeof entry.id === 'string' ? entry.id : '';
    if (!Array.isArray(entry.changes)) continue;
    for (let index = 0; index < entry.changes.length; index += 1) {
      const changeValue = entry.changes[index];
      if (!changeValue || typeof changeValue !== 'object') continue;
      const change = changeValue as Record<string, unknown>;
      if (!change.value || typeof change.value !== 'object' || Array.isArray(change.value)) continue;
      const value = change.value as Record<string, unknown>;
      const field = typeof change.field === 'string' ? change.field : 'unknown';
      const metadata = value.metadata && typeof value.metadata === 'object'
        ? value.metadata as Record<string, unknown>
        : {};
      const phoneNumberId = typeof metadata.phone_number_id === 'string' ? metadata.phone_number_id : '';
      const partnerInfo = extractPartnerAddedInfo(entryId, field, value);
      const wabaId = partnerInfo?.wabaId || entryId;
      const metaIds = new Set<string>();
      for (const message of Array.isArray(value.messages) ? value.messages : []) {
        if (message && typeof message === 'object' && typeof (message as Record<string, unknown>).id === 'string') {
          metaIds.add(String((message as Record<string, unknown>).id));
        }
      }
      for (const message of Array.isArray(value.message_echoes) ? value.message_echoes : []) {
        if (message && typeof message === 'object' && typeof (message as Record<string, unknown>).id === 'string') {
          metaIds.add(String((message as Record<string, unknown>).id));
        }
      }
      for (const status of Array.isArray(value.statuses) ? value.statuses : []) {
        if (status && typeof status === 'object') {
          const item = status as Record<string, unknown>;
          if (typeof item.id === 'string') metaIds.add(`status:${item.id}:${item.status || ''}:${item.timestamp || ''}`);
        }
      }
      const id = field === 'account_update'
        ? hostedEventId(entryId, field, value)
        : metaIds.size
          ? crypto.createHash('sha256').update(`${entryId}:${phoneNumberId}:${[...metaIds].sort().join('|')}`).digest('hex')
          : crypto.createHash('sha256').update(JSON.stringify({ wabaId: entryId, field, value, index })).digest('hex');
      events.push({ id, field, value, wabaId, phoneNumberId });
    }
  }
  return events;
}

export interface PartnerAddedInfo {
  wabaId: string;
  ownerBusinessId: string;
}

const META_ID_PATTERN = /^[0-9]{1,64}$/;

export function extractPartnerAddedInfo(
  entryId: string,
  field: string,
  value: Record<string, unknown>,
): PartnerAddedInfo | null {
  if (field !== 'account_update' || value.event !== 'PARTNER_ADDED') return null;
  const info = value.waba_info;
  if (!info || typeof info !== 'object' || Array.isArray(info)) return null;
  const wabaInfo = info as Record<string, unknown>;
  const wabaId = typeof wabaInfo.waba_id === 'string' ? wabaInfo.waba_id : '';
  const ownerBusinessId = typeof wabaInfo.owner_business_id === 'string' ? wabaInfo.owner_business_id : '';
  if (!META_ID_PATTERN.test(wabaId) || !META_ID_PATTERN.test(ownerBusinessId)) return null;
  if (entryId && entryId !== wabaId) return null;
  return { wabaId, ownerBusinessId };
}

export function hostedEventId(entryId: string, field: string, value: Record<string, unknown>): string {
  const partnerInfo = extractPartnerAddedInfo(entryId, field, value);
  const dedupeMaterial = partnerInfo
    ? `account_update:PARTNER_ADDED:${partnerInfo.wabaId}:${partnerInfo.ownerBusinessId}`
    : JSON.stringify({ entryId, field, value });
  return crypto.createHash('sha256').update(dedupeMaterial).digest('hex');
}

export function safeMetaDocumentId(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function privateCredentialDocumentPath(workspaceId: string, integrationId: string): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId) || !/^[A-Za-z0-9_-]{1,128}$/.test(integrationId)) {
    throw new Error('Invalid workspace credential path');
  }
  return `workspaces/${workspaceId}/private_credentials/${integrationId}`;
}

export function parseSecretBundle(rawJson: string): Record<string, string> {
  const parsed = JSON.parse(rawJson) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return Object.fromEntries(Object.entries(parsed)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

export function calculateAppSecretProof(systemUserToken: string, appSecret: string): string {
  return crypto.createHmac('sha256', appSecret).update(systemUserToken, 'utf8').digest('hex');
}

export function verifyMetaWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined, appSecret: string): boolean {
  const match = /^sha256=([a-f0-9]{64})$/i.exec(signatureHeader || '');
  if (!match || !appSecret) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest();
  const supplied = Buffer.from(match[1], 'hex');
  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}

export function canClaimPartnerAdded(isPlatformAdmin: boolean, pendingStatus: unknown, alreadyClaimed: boolean): boolean {
  return isPlatformAdmin && pendingStatus === 'awaiting_workspace_claim' && !alreadyClaimed;
}

export function classifyPartnerAdded(
  alreadyClaimed: boolean,
  existingOwnerBusinessId: string | null,
  incomingOwnerBusinessId: string,
): 'already_associated' | 'ownership_conflict_review' | 'pending_workspace_claim' {
  if (alreadyClaimed) return 'already_associated';
  if (existingOwnerBusinessId && existingOwnerBusinessId !== incomingOwnerBusinessId) return 'ownership_conflict_review';
  return 'pending_workspace_claim';
}

export function encryptCustomerToken(token: string, masterKey: string): string {
  if (!masterKey) throw new Error('Credential encryption key is unavailable');
  const key = /^[a-f0-9]{64}$/i.test(masterKey)
    ? Buffer.from(masterKey, 'hex')
    : crypto.createHash('sha256').update(masterKey, 'utf8').digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ciphertext.toString('base64url')}`;
}

export function decryptCustomerToken(encryptedToken: string, masterKey: string): string {
  if (!masterKey) throw new Error('Credential encryption key is unavailable');
  const [version, ivValue, tagValue, ciphertextValue, ...extra] = encryptedToken.split('.');
  if (version !== 'v1' || !ivValue || !tagValue || !ciphertextValue || extra.length) {
    throw new Error('Invalid encrypted credential payload');
  }
  const key = /^[a-f0-9]{64}$/i.test(masterKey)
    ? Buffer.from(masterKey, 'hex')
    : crypto.createHash('sha256').update(masterKey, 'utf8').digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivValue, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextValue, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

export interface GraphPhoneNumber {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  code_verification_status?: string;
  platform_type?: string;
  is_on_biz_app?: boolean;
}

export async function discoverCustomerPhoneNumbers(
  graphApiVersion: string,
  wabaId: string,
  customerBusinessToken: string,
  request: typeof fetch = fetch,
): Promise<GraphPhoneNumber[]> {
  const version = graphApiVersion.replace(/^v?/, 'v');
  if (!/^v\d+\.\d+$/.test(version) || !/^\d{1,64}$/.test(wabaId) || !customerBusinessToken) {
    throw new Error('Invalid phone discovery configuration');
  }
  const phoneNumbers = new Map<string, GraphPhoneNumber>();
  let after: string | undefined;
  for (let page = 0; page < 40; page += 1) {
    const url = new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(wabaId)}/phone_numbers`);
    url.searchParams.set('fields', 'id,display_phone_number,verified_name,quality_rating,code_verification_status,platform_type,is_on_biz_app');
    if (after) url.searchParams.set('after', after);
    let body: { data?: unknown; paging?: { next?: unknown; cursors?: { after?: unknown } } };
    try {
      body = await metaGraphRequest<typeof body>(url.toString(), customerBusinessToken, { method: 'GET' }, request);
    } catch (error) {
      if (error && typeof error === 'object') Object.assign(error, { metaStage: 'phone_numbers_lookup' });
      throw error;
    }
    if (!Array.isArray(body.data)) {
      throw Object.assign(new Error('Meta returned an invalid phone-number listing response.'), {
        status: 502, metaCode: 'INVALID_PHONE_NUMBERS_RESPONSE', metaStage: 'phone_numbers_lookup',
      });
    }
    for (const entry of body.data) {
      if (!entry || typeof entry !== 'object') continue;
      const phone = entry as Record<string, unknown>;
      if (typeof phone.id === 'string' && /^\d{1,64}$/.test(phone.id)) {
        phoneNumbers.set(phone.id, phone as unknown as GraphPhoneNumber);
      }
    }
    if (!body.paging?.next) break;
    if (typeof body.paging.cursors?.after !== 'string' || !body.paging.cursors.after) {
      throw new Error('Meta phone number paging response is incomplete');
    }
    after = body.paging.cursors.after;
    if (page === 39) throw new Error('Meta phone number result exceeded supported pagination limit');
  }
  const results = [...phoneNumbers.values()];
  if (!results.length) throw new Error('No customer phone numbers were returned');
  return results;
}

export async function retrieveCustomerBusinessToken(
  graphApiVersion: string,
  ownerBusinessId: string,
  systemUserToken: string,
  appSecret: string,
  request: typeof fetch = fetch,
): Promise<string> {
  const version = graphApiVersion.replace(/^v?/, 'v');
  if (!/^v\d+\.\d+$/.test(version) || !/^\d{1,64}$/.test(ownerBusinessId) || !systemUserToken || !appSecret) {
    throw new Error('Invalid customer token retrieval configuration');
  }
  const url = `https://graph.facebook.com/${version}/${encodeURIComponent(ownerBusinessId)}/system_user_access_tokens`;
  const form = new URLSearchParams({
    appsecret_proof: calculateAppSecretProof(systemUserToken, appSecret),
    fetch_only: 'true',
  });
  const response = await request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${systemUserToken}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });
  const body = await response.json() as { access_token?: unknown; data?: unknown };
  const tokens = new Set<string>();
  if (typeof body.access_token === 'string' && body.access_token) tokens.add(body.access_token);
  if (Array.isArray(body.data)) {
    for (const item of body.data) {
      if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).access_token === 'string') {
        tokens.add(String((item as Record<string, unknown>).access_token));
      }
    }
  }
  if (!response.ok || tokens.size !== 1) {
    throw new Error('Meta customer business token retrieval failed');
  }
  return [...tokens][0];
}

export const HOSTED_META_LANDING_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Konnector onboarding</title></head><body><main><h1>Meta onboarding</h1><p>This page does not confirm or complete an account connection. Return to Konnector to check your workspace integrations.</p><a href="/">Return to Konnector</a></main></body></html>`;

export function registerHostedMetaLanding(app: Express): void {
  app.get('/api/oauth/meta/callback', (_req: Request, res: Response) => {
    res.set({
      'Cache-Control': 'no-store, max-age=0',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    }).status(200).type('html').send(HOSTED_META_LANDING_HTML);
  });
  app.all('/api/oauth/meta/callback', (_req: Request, res: Response) => {
    res.set('Allow', 'GET').status(405).type('text/plain').send('Method Not Allowed');
  });
}
