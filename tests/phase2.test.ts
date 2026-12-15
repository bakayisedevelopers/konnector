import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { consumeApiQuota } from '../functions/src/rateLimit.js';
import { metaGraphRequest, normalizeMetaTemplate, validateTemplateDraft } from '../functions/src/metaTemplates.js';
import { planTemplateReconciliation } from '../functions/src/templateReconciliation.js';
import { extractMetaChanges } from '../functions/src/metaHostedSignup.js';
import { MAX_WHATSAPP_MEDIA_BYTES, messageTypeForMime, metaMediaPayload, validateWhatsAppMedia } from '../functions/src/metaMedia.js';
import { createSignupState, exchangeEmbeddedSignupCode, hashSignupState, signupStateIsUsable, validateSignupIdentifiers } from '../functions/src/metaJsSignup.js';
import { hasCurrentWhatsAppConsent } from '../functions/src/consent.js';
import { extractGrantedPermissions, maskE164, normalizeE164, sanitizeMetaError, validateInternalMetaAssetMembership, validateInternalMetaTestInput } from '../functions/src/metaInternalTest.js';

class MemoryFirestore {
  readonly records = new Map<string, Record<string, unknown>>();
  private lock = Promise.resolve();
  doc(path: string) { return { path }; }
  async runTransaction<T>(callback: (transaction: any) => Promise<T>): Promise<T> {
    let unlock!: () => void;
    const previous = this.lock;
    this.lock = new Promise<void>((resolve) => { unlock = resolve; });
    await previous;
    try {
      return await callback({
        getAll: async (...refs: Array<{ path: string }>) => refs.map((ref) => ({ exists: this.records.has(ref.path), get: (key: string) => this.records.get(ref.path)?.[key] })),
        set: (ref: { path: string }, data: Record<string, unknown>, options: { merge?: boolean }) => {
          this.records.set(ref.path, options.merge ? { ...this.records.get(ref.path), ...data } : data);
        },
      });
    } finally { unlock(); }
  }
}

describe('Phase 2 Meta/API helpers', () => {
  it('validates isolated internal Meta test assets and returns only sanitized diagnostics', () => {
    const input = validateInternalMetaTestInput({
      wabaId: '123456', phoneNumberId: '654321', testPhoneNumber: '+27 82 123 4567',
      allowedRecipients: ['+27 82 765 4321'],
    });
    expect(input).toMatchObject({ wabaId: '123456', phoneNumberId: '654321', testPhoneNumber: '+27821234567', allowedRecipients: ['+27827654321'] });
    expect(maskE164('+27827654321')).toBe('+••••••4321');
    expect(() => normalizeE164('0821234567')).toThrow();
    expect(() => validateInternalMetaTestInput({ ...input, allowedRecipients: ['+27827654321', '+27827654321'] })).toThrow();
    expect(sanitizeMetaError({ status: 403, metaCode: 10, message: 'access_token=should-not-escape' })).toEqual({
      httpStatus: 403, metaCode: '10', metaSubcode: null, errorType: null,
      category: 'insufficient_permissions', stage: null, message: 'access_token=[redacted]',
    });
    expect(sanitizeMetaError({ status: 401, metaCode: 190, metaSubcode: 463, metaType: 'OAuthException', metaStage: 'permissions_check', message: 'Error validating access token: Session has expired. EAAvery-secret-token-value' })).toEqual({
      httpStatus: 401, metaCode: '190', metaSubcode: '463', errorType: 'OAuthException',
      category: 'credential_expired', stage: 'permissions_check',
      message: 'Error validating access token: Session has expired. [redacted token]',
    });
    expect(sanitizeMetaError({ status: 401, metaCode: 190, message: 'Token value is present: secret-value' }, ['secret-value']).message).toBe('Token value is present: [redacted]');
    expect(extractGrantedPermissions({ data: [
      { permission: 'whatsapp_business_messaging', status: 'granted' },
      { permission: 'email', status: 'granted' },
      { permission: 'business_management', status: 'declined' },
    ] })).toEqual(['whatsapp_business_messaging']);
  });

  it('only accepts a selected phone number that Meta returned for the configured WABA', () => {
    expect(validateInternalMetaAssetMembership('123456', '654321', '123456', [
      { id: '654321', display_phone_number: '+27 82 123 4567', verified_name: 'Konnector Test' },
    ])).toEqual({ verifiedPhoneNumber: '+27821234567', verifiedPhoneName: 'Konnector Test' });
    expect(() => validateInternalMetaAssetMembership('123456', '654321', '999999', [])).toThrow();
    expect(() => validateInternalMetaAssetMembership('123456', '654321', '123456', [{ id: '111111' }])).toThrow();
  });

  it('uses transactional API counters for burst, key, workspace, and endpoint quota scopes', async () => {
    const fake = new MemoryFirestore();
    const input = {
      workspaceId: 'ws-synthetic', keyId: 'key-synthetic', endpoint: 'messages.send', now: 60_001,
      limits: { workspacePerMinute: 2, workspacePerHour: 3, keyPerMinute: 2, keyPerHour: 3, endpointPerMinute: 1 },
    };
    expect((await consumeApiQuota(fake as unknown as Firestore, input)).allowed).toBe(true);
    const denied = await consumeApiQuota(fake as unknown as Firestore, input);
    expect(denied).toMatchObject({ allowed: false, retryAfterSeconds: 60, remaining: 0 });
    expect(fake.records.size).toBeGreaterThan(1);
  });

  it('validates and normalizes actual template shapes and exposes rejection reasons', () => {
    expect(validateTemplateDraft({ name: 'notice_1', language: 'en_US', category: 'UTILITY', bodyText: 'Hello {{1}}', bodyVariableExamples: { '1': 'Jabu' } })).toMatchObject({
      name: 'notice_1', language: 'en_US', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hello {{1}}' }],
    });
    expect(() => validateTemplateDraft({ name: 'bad name', category: 'UTILITY', bodyText: 'Hi' })).toThrow();
    expect(normalizeMetaTemplate({ name: 'notice_1', language: 'en_US', category: 'UTILITY', status: 'REJECTED', rejected_reason: 'Policy', components: [{ type: 'BODY', text: 'Hi' }] })).toMatchObject({
      status: 'REJECTED', providerApprovalStatus: 'REJECTED', rejectionReason: 'Policy', bodyText: 'Hi',
    });
    expect(normalizeMetaTemplate({ name: 'notice_1', language: 'en_US', category: 'UTILITY', status: 'PAUSED', components: [{ type: 'BODY', text: 'Hi' }] })).toMatchObject({ status: 'PAUSED', providerApprovalStatus: 'PAUSED' });
    expect(normalizeMetaTemplate({ name: 'notice_1', language: 'en_US', category: 'UTILITY', status: 'DISABLED', components: [{ type: 'BODY', text: 'Hi' }] })).toMatchObject({ status: 'DISABLED', providerApprovalStatus: 'DISABLED' });
  });

  it('requires numbered variable examples and sends them in Meta BODY example format', () => {
    const draft = validateTemplateDraft({
      name: 'notice_1', language: 'en_US', category: 'UTILITY', bodyText: 'Hello {{1}}, your booking {{2}} is ready.',
      bodyVariableExamples: { '1': 'Jabu', '2': 'BK-123' },
    });
    expect(draft.components).toEqual([{ type: 'BODY', text: 'Hello {{1}}, your booking {{2}} is ready.', example: { body_text: [['Jabu', 'BK-123']] } }]);
    expect(draft.bodyVariableExamples).toEqual({ '1': 'Jabu', '2': 'BK-123' });
    expect(() => validateTemplateDraft({ name: 'notice_1', language: 'en_US', category: 'UTILITY', bodyText: 'Hello {{1}}' })).toThrow(/sample value/);
    expect(() => validateTemplateDraft({ name: 'notice_1', language: 'en_US', category: 'UTILITY', bodyText: 'Hello {{2}}', bodyVariableExamples: { '2': 'Jabu' } })).toThrow(/sequential/);
  });

  it('reconciles a submitted draft to one exact workspace/WABA/name/language Meta identity', () => {
    const records = [
      { id: 'draft-original', workspaceId: 'ws-a', wabaId: 'waba-a', name: 'notice_1', language: 'en_US', source: 'local' },
      { id: 'meta-duplicate', workspaceId: 'ws-a', wabaId: 'waba-a', name: 'notice_1', language: 'en_US', source: 'meta', providerTemplateId: 'meta-123' },
      { id: 'other-workspace', workspaceId: 'ws-b', wabaId: 'waba-a', name: 'notice_1', language: 'en_US', source: 'local' },
      { id: 'other-waba', workspaceId: 'ws-a', wabaId: 'waba-b', name: 'notice_1', language: 'en_US', source: 'local' },
    ];
    expect(planTemplateReconciliation(records, {
      workspaceId: 'ws-a', wabaId: 'waba-a', name: 'notice_1', language: 'en_US', providerTemplateId: 'meta-123',
    }, 'meta-generated')).toEqual({ kind: 'canonical', canonicalId: 'draft-original', matchedDraftId: 'draft-original', duplicateIds: ['meta-duplicate'] });
  });

  it('extracts WhatsApp template status webhook updates with the WABA identity', () => {
    const events = extractMetaChanges({ object: 'whatsapp_business_account', entry: [{ id: 'waba-1', changes: [{
      field: 'message_template_status_update', value: { event: 'REJECTED', message_template_id: 'template-2', message_template_name: 'notice_1', message_template_language: 'en_US', reason: 'Policy' },
    }] }] });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ field: 'message_template_status_update', wabaId: 'waba-1', phoneNumberId: '' });
    expect(events[0].value.reason).toBe('Policy');
  });

  it('does not leak Graph errors or credentials and handles mocked Graph API requests', async () => {
    let capturedRequest: RequestInit | undefined;
    const mockedFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedRequest = init;
      return new Response(JSON.stringify({ data: [{ id: '77', name: 'notice_1', language: 'en_US', category: 'UTILITY', status: 'APPROVED' }] }), { status: 200 });
    }) as typeof fetch;
    const result = await metaGraphRequest<{ data: unknown[] }>('https://graph.facebook.com/v22.0/1/message_templates', 'synthetic-token', {}, mockedFetch);
    expect(result.data).toHaveLength(1);
    expect(new Headers(capturedRequest?.headers).get('authorization')).toBe('Bearer synthetic-token');
    const deniedFetch = (async () => new Response(JSON.stringify({ error: { message: 'permission denied', code: 10, error_subcode: 123, type: 'OAuthException' } }), { status: 403 })) as typeof fetch;
    await expect(metaGraphRequest('https://graph.facebook.com/v22.0/1', 'synthetic-token', {}, deniedFetch)).rejects.toMatchObject({
      status: 403, metaCode: 10, metaSubcode: 123, metaType: 'OAuthException',
    });
  });

  it('validates supported WhatsApp media and builds safe Graph payloads', () => {
    expect(validateWhatsAppMedia('image/jpeg', 10)).toBe('image/jpeg');
    expect(messageTypeForMime('application/pdf')).toBe('document');
    expect(metaMediaPayload('image', '123456', 'Caption')).toEqual({ image: { id: '123456', caption: 'Caption' } });
    expect(() => validateWhatsAppMedia('text/html', 12)).toThrow();
    expect(() => validateWhatsAppMedia('image/png', MAX_WHATSAPP_MEDIA_BYTES + 1)).toThrow();
    expect(() => metaMediaPayload('image', '../bad')).toThrow();
  });

  it('enforces current consent evidence and withdrawal for outbound WhatsApp', () => {
    const contact = {
      optInStatus: 'opted_in', consentStatus: 'opted_in', consentAt: new Date(1000), consentSource: 'web form',
      consentPurpose: 'appointment updates', consentEvidenceReference: 'consent-record-1', consentRecordedByUid: 'uid-a',
    };
    expect(hasCurrentWhatsAppConsent(contact, 2000)).toBe(true);
    expect(hasCurrentWhatsAppConsent({ ...contact, consentEvidenceReference: '' }, 2000)).toBe(false);
    expect(hasCurrentWhatsAppConsent({ ...contact, consentWithdrawnAt: new Date(1500) }, 2000)).toBe(false);
    expect(hasCurrentWhatsAppConsent({ ...contact, consentAt: new Date(3000) }, 2000)).toBe(false);
  });

  it('binds JS Embedded Signup state to a one-use expiring session and exchanges code server-side', async () => {
    const { state, stateHash } = createSignupState();
    expect(stateHash).toBe(hashSignupState(state));
    expect(state.length).toBeGreaterThanOrEqual(40);
    expect(signupStateIsUsable({ status: 'pending', expiresAt: { toMillis: () => 2_000 } }, 1_000)).toBe(true);
    expect(signupStateIsUsable({ status: 'completed', expiresAt: { toMillis: () => 2_000 } }, 1_000)).toBe(false);
    expect(validateSignupIdentifiers({ wabaId: '123', phoneNumberId: '456', businessId: '789' })).toMatchObject({ wabaId: '123', phoneNumberId: '456' });
    expect(() => validateSignupIdentifiers({ wabaId: '../bad', phoneNumberId: '456' })).toThrow();
    let requested = '';
    const mockedFetch = (async (url: string | URL | Request) => {
      requested = String(url);
      return new Response(JSON.stringify({ access_token: 'synthetic-customer-access-token' }), { status: 200 });
    }) as typeof fetch;
    const accessToken = await exchangeEmbeddedSignupCode('1234567', 'synthetic-app-secret', 'synthetic-code-12345', 'https://example.test/callback', 'v22.0', mockedFetch);
    expect(accessToken).toBe('synthetic-customer-access-token');
    expect(new URL(requested).searchParams.get('client_secret')).toBe('synthetic-app-secret');
  });
});
