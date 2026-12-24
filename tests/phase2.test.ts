import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { consumeApiQuota } from '../functions/src/rateLimit.js';
import { metaGraphRequest, normalizeMetaTemplate, validateTemplateDraft } from '../functions/src/metaTemplates.js';
import { planTemplateReconciliation } from '../functions/src/templateReconciliation.js';
import { extractMetaChanges } from '../functions/src/metaHostedSignup.js';
import { MAX_WHATSAPP_MEDIA_BYTES, messageTypeForMime, metaMediaPayload, validateWhatsAppMedia } from '../functions/src/metaMedia.js';
import { canStartCoexistenceSync, createSignupState, embeddedSignupEventMatchesMethod, embeddedSignupGraphVersion, exchangeEmbeddedSignupCode, hashSignupState, hasRequiredEmbeddedSignupScopes, isActiveMetaPhoneBindingFor, isEmbeddedSignupTestWorkspace, isMetaCoexistencePhoneReady, metaPhoneBindingConflicts, metaPhoneRegistrationAction, metaWabaBindingConflicts, parseEmbeddedSignupMessage, shouldPreserveExistingEmbeddedIntegration, signupStateIsUsable, uniqueMetaAssetWorkspace, validateEmbeddedSignupTokenInfo, validateRegistrationPin, validateSignupIdentifiers } from '../functions/src/metaJsSignup.js';
import { hasCurrentWhatsAppConsent } from '../functions/src/consent.js';
import { extractGrantedPermissions, maskE164, normalizeE164, sanitizeMetaError, validateInternalMetaAssetMembership, validateInternalMetaTestInput } from '../functions/src/metaInternalTest.js';
import { createMetaEmbeddedSignupLoginOptions } from '../src/lib/metaEmbeddedSignupLaunch.ts';
import { routedMessagesFromMetaChange } from '../functions/src/metaMessageRouting.js';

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
  it('launches the verified Embedded Signup v4 configuration with session info version 3', () => {
    expect(createMetaEmbeddedSignupLoginOptions('3153347924997522')).toEqual({
      config_id: '3153347924997522',
      response_type: 'code',
      override_default_response_type: true,
      extras: { setup: {}, version: 'v4', sessionInfoVersion: '3' },
    });
    expect(createMetaEmbeddedSignupLoginOptions('3153347924997522', 'whatsapp_business_app_coexistence').extras).toEqual({
      setup: {}, version: 'v4', sessionInfoVersion: '3', featureType: 'whatsapp_business_app_onboarding',
    });
    expect(() => createMetaEmbeddedSignupLoginOptions('not-a-config')).toThrow();
  });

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
    expect(signupStateIsUsable({ status: 'awaiting_authorization', expiresAt: { toMillis: () => 2_000 } }, 1_000)).toBe(true);
    expect(signupStateIsUsable({ status: 'awaiting_authorization', expiresAt: { toMillis: () => 1_000 } }, 1_000)).toBe(false);
    expect(signupStateIsUsable({ status: 'processing', expiresAt: { toMillis: () => 2_000 } }, 1_000)).toBe(false);
    expect(signupStateIsUsable({ status: 'completed', expiresAt: { toMillis: () => 2_000 } }, 1_000)).toBe(false);
    expect(validateSignupIdentifiers({ wabaId: '123', phoneNumberId: '456', businessId: '789' })).toMatchObject({ wabaId: '123', phoneNumberId: '456' });
    expect(validateSignupIdentifiers({ waba_id: '123', phone_number_id: '456', business_id: '789' })).toMatchObject({ wabaId: '123', phoneNumberId: '456' });
    expect(() => validateSignupIdentifiers({ wabaId: '../bad', phoneNumberId: '456' })).toThrow();
    expect(() => validateSignupIdentifiers({ waba_id: '123', waba_ids: ['123', '456'] })).toThrow(/Multiple WhatsApp accounts/);
    expect(isEmbeddedSignupTestWorkspace({ isReviewWorkspace: true, environmentMode: 'test', status: 'active' })).toBe(true);
    expect(isEmbeddedSignupTestWorkspace({ isReviewWorkspace: true, environmentMode: 'production', status: 'active' })).toBe(false);
    expect(hasRequiredEmbeddedSignupScopes(['whatsapp_business_management', 'whatsapp_business_messaging'])).toBe(true);
    expect(hasRequiredEmbeddedSignupScopes(['whatsapp_business_messaging'])).toBe(false);
    expect(parseEmbeddedSignupMessage('https://www.facebook.com', JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: { waba_id: '123', phone_number_id: '456' } }))).toMatchObject({ kind: 'finished', account: { wabaId: '123', phoneNumberId: '456' } });
    expect(parseEmbeddedSignupMessage('https://evilfacebook.com', { type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: { waba_id: '123' } })).toBeNull();
    expect(parseEmbeddedSignupMessage('https://www.facebook.com', { type: 'WA_EMBEDDED_SIGNUP', event: 'CANCEL' })).toEqual({ kind: 'cancelled' });
    expect(parseEmbeddedSignupMessage('https://www.facebook.com', { type: 'WA_EMBEDDED_SIGNUP', event: 'ERROR', data: { error_message: 'Eligibility restriction' } })).toEqual({ kind: 'error', message: 'Eligibility restriction' });
    expect(parseEmbeddedSignupMessage('https://www.facebook.com', { type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', data: { waba_id: '123' } })).toMatchObject({ kind: 'finished', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', account: { wabaId: '123' } });
    expect(embeddedSignupEventMatchesMethod('FINISH', 'standard_cloud_api')).toBe(true);
    expect(embeddedSignupEventMatchesMethod('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', 'whatsapp_business_app_coexistence')).toBe(true);
    expect(embeddedSignupEventMatchesMethod('FINISH', 'whatsapp_business_app_coexistence')).toBe(false);
    expect(isMetaCoexistencePhoneReady({ is_on_biz_app: true, platform_type: 'CLOUD_API' })).toBe(true);
    expect(isMetaCoexistencePhoneReady({ is_on_biz_app: false, platform_type: 'CLOUD_API' })).toBe(false);
    expect(canStartCoexistenceSync('not_requested')).toBe(true);
    expect(canStartCoexistenceSync('requested')).toBe(false);
    expect(validateRegistrationPin('123456')).toBe('123456');
    expect(() => validateRegistrationPin('12345')).toThrow();
    let requested = '';
    const mockedFetch = (async (url: string | URL | Request) => {
      requested = String(url);
      return new Response(JSON.stringify({ access_token: 'synthetic-customer-access-token' }), { status: 200 });
    }) as typeof fetch;
    const exchange = await exchangeEmbeddedSignupCode('1234567', 'synthetic-app-secret', 'synthetic-code-12345', 'v27.0', mockedFetch);
    expect(exchange.accessToken).toBe('synthetic-customer-access-token');
    expect(new URL(requested).searchParams.get('client_secret')).toBe('synthetic-app-secret');
    expect(new URL(requested).searchParams.get('redirect_uri')).toBeNull();
  });

  it('keeps Cloud API, Business App echoes, and opted-in history origins and directions distinct', () => {
    const inbound = routedMessagesFromMetaChange('messages', { messages: [{ id: 'wamid-in', from: '27820001111', timestamp: '1760000000', type: 'text', text: { body: 'Hello' } }] });
    expect(inbound[0]).toMatchObject({ direction: 'inbound', origin: 'cloud_api', billable: true, contactPhone: '27820001111' });
    const echo = routedMessagesFromMetaChange('smb_message_echoes', { message_echoes: [{ id: 'wamid-mobile', to: '27820002222', timestamp: '1760000001', type: 'text', text: { body: 'Sent from app' } }] });
    expect(echo[0]).toMatchObject({ direction: 'outbound', origin: 'whatsapp_business_app', billable: false, contactPhone: '27820002222' });
    const history = routedMessagesFromMetaChange('history', { history: [{ threads: [{ id: '27820002222', context: { username: 'Jabu', user_id: 'bsuid-1' }, messages: [
      { id: 'hist-in', from: '27820002222', timestamp: '1760000002', type: 'text', text: { body: 'Received' } },
      { id: 'hist-out', from: '27820009999', timestamp: '1760000003', type: 'text', text: { body: 'Sent' } },
    ] }] }] }, '+27820009999');
    expect(history.map((item) => [item.direction, item.origin, item.billable])).toEqual([
      ['inbound', 'whatsapp_business_app_history', false], ['outbound', 'whatsapp_business_app_history', false],
    ]);
  });

  it('validates token application, exact WhatsApp scopes, and both token expiry clocks', () => {
    const info = { is_valid: true, app_id: '12345', scopes: ['whatsapp_business_management'], granular_scopes: [{ scope: 'whatsapp_business_messaging' }], expires_at: 5000, data_access_expires_at: 6000 };
    expect(validateEmbeddedSignupTokenInfo(info, '12345', 1000)).toEqual({ scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'], expiresAtSeconds: 5000, dataAccessExpiresAtSeconds: 6000 });
    expect(() => validateEmbeddedSignupTokenInfo({ ...info, app_id: 'other' }, '12345', 1000)).toThrow();
    expect(() => validateEmbeddedSignupTokenInfo({ ...info, expires_at: 1 }, '12345', 1000)).toThrow();
    expect(() => validateEmbeddedSignupTokenInfo({ ...info, data_access_expires_at: 1 }, '12345', 1000)).toThrow();
    expect(() => validateEmbeddedSignupTokenInfo({ ...info, scopes: ['whatsapp_business_management'], granular_scopes: [] }, '12345', 1000)).toThrow();
  });

  it('uses the Embedded Signup Graph version independently of the legacy general API version', () => {
    expect(embeddedSignupGraphVersion(undefined)).toBe('v27.0');
    expect(embeddedSignupGraphVersion('v26.0')).toBe('v26.0');
    expect(embeddedSignupGraphVersion('not-a-version')).toBe('v27.0');
  });

  it('does not repeat provider registration and requires confirmed Meta phone state', () => {
    expect(metaPhoneRegistrationAction({ status: 'CONNECTED', code_verification_status: 'VERIFIED' })).toBe('ready');
    expect(metaPhoneRegistrationAction({ status: 'PENDING', code_verification_status: 'VERIFIED' })).toBe('register_number');
    expect(metaPhoneRegistrationAction({ status: 'PENDING', code_verification_status: 'VERIFIED' }, true)).toBe('registration_pending');
    expect(metaPhoneRegistrationAction({ status: 'CONNECTED', code_verification_status: 'NOT_VERIFIED' })).toBe('number_verification_required');
    expect(metaPhoneRegistrationAction({ status: 'MIGRATED', code_verification_status: 'VERIFIED' })).toBe('number_verification_required');
  });

  it('routes WABA-level template events to one tenant even when its workspace has several phone integrations', () => {
    expect(uniqueMetaAssetWorkspace([
      { workspaceId: 'workspace-a', integrationId: 'phone-a' },
      { workspaceId: 'workspace-a', integrationId: 'phone-b' },
    ])).toBe('workspace-a');
    expect(uniqueMetaAssetWorkspace([
      { workspaceId: 'workspace-a', integrationId: 'phone-a' },
      { workspaceId: 'workspace-b', integrationId: 'phone-b' },
    ])).toBeNull();
    expect(uniqueMetaAssetWorkspace([])).toBeNull();
  });

  it('enforces one active phone binding across tenants while allowing one WABA to serve numbers in the same workspace', () => {
    const intent = { workspaceId: 'workspace-a', integrationId: 'phone-b', stateHash: 'state-b' };
    expect(metaPhoneBindingConflicts({ status: 'active', workspaceId: 'workspace-a', integrationId: 'phone-b' }, intent)).toBe(false);
    expect(metaPhoneBindingConflicts({ status: 'active', workspaceId: 'workspace-b', integrationId: 'phone-a' }, intent)).toBe(true);
    expect(metaPhoneBindingConflicts({ status: 'reserved', workspaceId: 'workspace-b', integrationId: 'phone-a', stateHash: 'state-a', expiresAt: 5000 }, intent, 1000)).toBe(true);
    expect(metaPhoneBindingConflicts({ status: 'reserved', workspaceId: 'workspace-b', integrationId: 'phone-a', stateHash: 'state-a', expiresAt: 500 }, intent, 1000)).toBe(false);
    expect(metaWabaBindingConflicts({ status: 'active', workspaceId: 'workspace-b' }, 'workspace-a')).toBe(true);
    expect(metaWabaBindingConflicts({ status: 'reserved', workspaceId: 'workspace-a', expiresAt: 5000 }, 'workspace-a', 1000)).toBe(false);
    expect(isActiveMetaPhoneBindingFor({ status: 'active', workspaceId: 'workspace-a', integrationId: 'phone-b' }, 'workspace-a', 'phone-b')).toBe(true);
    expect(isActiveMetaPhoneBindingFor({ status: 'active', workspaceId: 'workspace-b', integrationId: 'phone-b' }, 'workspace-a', 'phone-b')).toBe(false);
    expect(shouldPreserveExistingEmbeddedIntegration({ onboardingMethod: 'embedded_signup', status: 'connected', hasStoredCredentials: true })).toBe(true);
    expect(shouldPreserveExistingEmbeddedIntegration({ onboardingMethod: 'embedded_signup', status: 'configuring_webhooks', hasStoredCredentials: false })).toBe(false);
  });
});
