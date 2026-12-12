import { describe, expect, it } from 'vitest';
import type { Express, Request, Response } from 'express';
import crypto from 'node:crypto';
import {
  calculateAppSecretProof,
  canClaimPartnerAdded,
  classifyPartnerAdded,
  discoverCustomerPhoneNumbers,
  decryptCustomerToken,
  encryptCustomerToken,
  extractMetaChanges,
  extractPartnerAddedInfo,
  parseSecretBundle,
  privateCredentialDocumentPath,
  registerHostedMetaLanding,
  retrieveCustomerBusinessToken,
  verifyMetaWebhookSignature,
} from '../functions/src/metaHostedSignup.js';

describe('Meta hosted signup onboarding', () => {
  it('reads all credentials from a single JSON Secret Manager bundle', () => {
    expect(parseSecretBundle(JSON.stringify({
      META_WEBHOOK_VERIFY_TOKEN: 'synthetic-verify-token',
      META_APP_SECRET: 'synthetic-app-secret',
      META_SYSTEM_USER_TOKEN: 'synthetic-system-token',
      KONNECTOR_MASTER_KEY: 'synthetic-master-key',
      META_APP_ID: 42,
    }))).toEqual({
      META_WEBHOOK_VERIFY_TOKEN: 'synthetic-verify-token',
      META_APP_SECRET: 'synthetic-app-secret',
      META_SYSTEM_USER_TOKEN: 'synthetic-system-token',
      KONNECTOR_MASTER_KEY: 'synthetic-master-key',
    });
    expect(parseSecretBundle('[]')).toEqual({});
  });

  it('extracts a signed PARTNER_ADDED notification without requiring a registered WABA', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [{
        id: '123456789',
        changes: [{
          field: 'account_update',
          value: { event: 'PARTNER_ADDED', waba_info: { waba_id: '123456789', owner_business_id: '987654321' } },
        }],
      }],
    };
    const events = extractMetaChanges(payload);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ field: 'account_update', wabaId: '123456789', phoneNumberId: '' });
    expect(extractPartnerAddedInfo(events[0].wabaId, events[0].field, events[0].value)).toEqual({
      wabaId: '123456789', ownerBusinessId: '987654321',
    });
    expect(extractMetaChanges(payload)[0].id).toBe(events[0].id);
    const retry = structuredClone(payload);
    (retry.entry[0].changes[0].value as Record<string, unknown>).delivery_metadata = { attempt: 2 };
    expect(extractMetaChanges(retry)[0].id).toBe(events[0].id);
  });

  it('rejects malformed or inconsistent partner account identifiers', () => {
    expect(extractPartnerAddedInfo('123', 'account_update', {
      event: 'PARTNER_ADDED', waba_info: { waba_id: '456', owner_business_id: '789' },
    })).toBeNull();
    expect(extractPartnerAddedInfo('123', 'account_update', {
      event: 'PARTNER_ADDED', waba_info: { waba_id: '123', owner_business_id: '../other' },
    })).toBeNull();
  });

  it('validates Meta webhook signatures and rejects tampering', () => {
    const rawBody = Buffer.from('{"object":"whatsapp_business_account"}');
    const appSecret = 'synthetic-app-secret';
    const digest = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
    expect(verifyMetaWebhookSignature(rawBody, `sha256=${digest}`, appSecret)).toBe(true);
    expect(verifyMetaWebhookSignature(Buffer.from(`${rawBody} `), `sha256=${digest}`, appSecret)).toBe(false);
    expect(verifyMetaWebhookSignature(rawBody, undefined, appSecret)).toBe(false);
  });

  it('generates the documented appsecret_proof and requests a customer business token', async () => {
    const appSecret = 'synthetic-app-secret';
    const systemToken = 'synthetic-system-user-token';
    const expectedProof = crypto.createHmac('sha256', appSecret).update(systemToken).digest('hex');
    expect(calculateAppSecretProof(systemToken, appSecret)).toBe(expectedProof);
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const mockedFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedInit = init;
      return new Response(JSON.stringify({ access_token: 'synthetic-customer-token' }), { status: 200 });
    }) as typeof fetch;
    const token = await retrieveCustomerBusinessToken('v22.0', '987654321', systemToken, appSecret, mockedFetch);
    expect(token).toBe('synthetic-customer-token');
    expect(capturedUrl).toBe('https://graph.facebook.com/v22.0/987654321/system_user_access_tokens');
    expect(capturedInit?.method).toBe('POST');
    expect(new Headers(capturedInit?.headers).get('authorization')).toBe(`Bearer ${systemToken}`);
    const form = new URLSearchParams(String(capturedInit?.body));
    expect(form.get('appsecret_proof')).toBe(expectedProof);
    expect(form.get('fetch_only')).toBe('true');
  });

  it('discovers and retains multiple customer phone numbers and metadata', async () => {
    let capturedUrl = '';
    let capturedHeaders: Headers | undefined;
    const mockedFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeaders = new Headers(init?.headers);
      return new Response(JSON.stringify({ data: [
        { id: '111', display_phone_number: '+1 555 0101', verified_name: 'Acme One' },
        { id: '222', display_phone_number: '+1 555 0102', verified_name: 'Acme Two' },
      ] }), { status: 200 });
    }) as typeof fetch;
    const numbers = await discoverCustomerPhoneNumbers('v22.0', '123456789', 'synthetic-customer-token', mockedFetch);
    expect(numbers.map((number) => number.id)).toEqual(['111', '222']);
    expect(numbers[0].verified_name).toBe('Acme One');
    expect(new URL(capturedUrl).searchParams.get('fields')).toContain('verified_name');
    expect(capturedHeaders?.get('authorization')).toBe('Bearer synthetic-customer-token');
  });

  it('follows Meta phone-number cursors without trusting a response-provided URL', async () => {
    const requestedUrls: string[] = [];
    const pages = [
      { data: [{ id: '111' }], paging: { next: 'https://attacker.invalid/', cursors: { after: 'cursor-1' } } },
      { data: [{ id: '222' }] },
    ];
    const mockedFetch = (async (url: string | URL | Request) => {
      requestedUrls.push(String(url));
      return new Response(JSON.stringify(pages.shift()), { status: 200 });
    }) as typeof fetch;
    const numbers = await discoverCustomerPhoneNumbers('v22.0', '123456789', 'synthetic-customer-token', mockedFetch);
    expect(numbers.map((number) => number.id)).toEqual(['111', '222']);
    expect(requestedUrls).toHaveLength(2);
    expect(new URL(requestedUrls[1]).origin).toBe('https://graph.facebook.com');
    expect(new URL(requestedUrls[1]).searchParams.get('after')).toBe('cursor-1');
  });

  it('encrypts customer tokens and allows only pending, unclaimed events to proceed', () => {
    const token = 'synthetic-customer-token';
    const masterKey = 'a'.repeat(64);
    const encrypted = encryptCustomerToken(token, masterKey);
    expect(encrypted).not.toContain(token);
    expect(encrypted.split('.')).toHaveLength(4);
    expect(decryptCustomerToken(encrypted, masterKey)).toBe(token);
    expect(canClaimPartnerAdded(true, 'awaiting_workspace_claim', false)).toBe(true);
    expect(canClaimPartnerAdded(false, 'awaiting_workspace_claim', false)).toBe(false);
    expect(canClaimPartnerAdded(true, 'associated', false)).toBe(false);
    expect(canClaimPartnerAdded(true, 'awaiting_workspace_claim', true)).toBe(false);
    expect(classifyPartnerAdded(false, null, '987')).toBe('pending_workspace_claim');
    expect(classifyPartnerAdded(true, null, '987')).toBe('already_associated');
    expect(classifyPartnerAdded(false, '111', '987')).toBe('ownership_conflict_review');
    expect(privateCredentialDocumentPath('workspace_a', 'integration_1'))
      .not.toBe(privateCredentialDocumentPath('workspace_b', 'integration_1'));
    expect(() => privateCredentialDocumentPath('../other', 'integration_1')).toThrow();
  });

  it('keeps existing message and status event extraction intact', () => {
    const events = extractMetaChanges({
      object: 'whatsapp_business_account',
      entry: [{ id: '123456789', changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: '5550001' },
          messages: [{ id: 'wamid.synthetic', from: '15550000000', type: 'text' }],
          statuses: [{ id: 'wamid.outbound', status: 'delivered', timestamp: '1' }],
        },
      }] }],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ field: 'messages', wabaId: '123456789', phoneNumberId: '5550001' });
    expect(events[0].value.messages).toHaveLength(1);
    expect(events[0].value.statuses).toHaveLength(1);
  });

  describe('neutral redirect landing endpoint', () => {
    it('shows a generic status, ignores OAuth query parameters, and does not redirect', async () => {
      const routes: Record<string, (...args: unknown[]) => unknown> = {};
      const app = {
        get: (path: string, handler: (...args: unknown[]) => unknown) => { routes[`GET ${path}`] = handler; },
        all: (path: string, handler: (...args: unknown[]) => unknown) => { routes[`ALL ${path}`] = handler; },
      } as unknown as Express;
      registerHostedMetaLanding(app);
      const response = {
        headers: {} as Record<string, string>, code: 0, contentType: '', body: '',
        set(values: Record<string, string>) { Object.assign(this.headers, values); return this; },
        status(code: number) { this.code = code; return this; },
        type(value: string) { this.contentType = value; return this; },
        send(body: string) { this.body = body; return this; },
      };
      await routes['GET /api/oauth/meta/callback'](
        { query: { code: 'synthetic-code', state: 'synthetic-state', access_token: 'should-not-appear' } } as unknown as Request,
        response as unknown as Response,
      );
      expect(response.code).toBe(200);
      expect(response.headers['Cache-Control']).toContain('no-store');
      expect(response.headers['Referrer-Policy']).toBe('no-referrer');
      expect(response.headers['Content-Security-Policy']).toContain("default-src 'none'");
      expect(response.contentType).toBe('html');
      expect(response.body).toContain('does not confirm or complete an account connection');
      expect(response.body).not.toContain('synthetic-code');
      expect(response.body).not.toContain('synthetic-state');
      expect(response.body).not.toContain('should-not-appear');
      expect(response.body).toContain('href="/"');
    });

    it('allows only GET requests', async () => {
      const routes: Record<string, (...args: unknown[]) => unknown> = {};
      const app = {
        get: (path: string, handler: (...args: unknown[]) => unknown) => { routes[`GET ${path}`] = handler; },
        all: (path: string, handler: (...args: unknown[]) => unknown) => { routes[`ALL ${path}`] = handler; },
      } as unknown as Express;
      registerHostedMetaLanding(app);
      const response = {
        headers: {} as Record<string, string>, code: 0, contentType: '', body: '',
        set(name: string, value: string) { this.headers[name] = value; return this; },
        status(code: number) { this.code = code; return this; },
        type(value: string) { this.contentType = value; return this; },
        send(body: string) { this.body = body; return this; },
      };
      await routes['ALL /api/oauth/meta/callback'](
        {} as Request,
        response as unknown as Response,
      );
      expect(response.code).toBe(405);
      expect(response.headers.Allow).toBe('GET');
      expect(response.body).toBe('Method Not Allowed');
    });
  });
});
