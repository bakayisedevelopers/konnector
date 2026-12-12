import crypto from 'node:crypto';
import http from 'node:http';
import { beforeEach, describe, expect, it } from 'vitest';
import { createKonnectorApp } from '../server/app.ts';
import { buildWhatsAppGraphPayload, isWithin24HourWindow, whatsappAdapter } from '../server/adapters/whatsappAdapter.ts';
import {
  decryptSecret,
  encryptSecret,
  generateApiKey,
  isPrivateOrReservedIp,
  resetRateLimitsForTests,
  validateSafeWebhookUrl,
  verifyApiKeyHash,
  verifyMetaWebhookSignature,
} from '../server/security.ts';
import { getVault, resetVaultForTests } from '../server/vault.ts';
import {
  canManageIntegrationsAndKeys,
  canManageWorkspaceSettings,
  canSendMessages,
} from '../src/shared/constants.ts';

async function requestApp(
  app: ReturnType<typeof createKonnectorApp>,
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: unknown } = {}
): Promise<{ status: number; json: Record<string, unknown>; text: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        return reject(new Error('Invalid test server address'));
      }
      try {
        const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
          method,
          headers: {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...(options.headers || {}),
          },
          body: options.body ? JSON.stringify(options.body) : undefined,
        });
        const text = await res.text();
        let json: Record<string, unknown> = {};
        try {
          json = JSON.parse(text) as Record<string, unknown>;
        } catch {
          // Non-JSON response (e.g. webhook challenge)
        }
        const hdrs: http.IncomingHttpHeaders = {};
        res.headers.forEach((v, k) => {
          hdrs[k] = v;
        });
        resolve({ status: res.status, json, text, headers: hdrs });
      } catch (err) {
        reject(err);
      } finally {
        server.close();
      }
    });
  });
}

describe('Konnector Security, RBAC, REST API, and Adapter Tests', () => {
  beforeEach(() => {
    resetVaultForTests();
    resetRateLimitsForTests();
  });

  it('encrypts and decrypts WhatsApp secrets with AES-256-GCM without exposing plaintext', () => {
    const secret = 'EAAG_super_secret_meta_token_123';
    const ciphertext = encryptSecret(secret);
    expect(ciphertext).not.toContain(secret);
    expect(decryptSecret(ciphertext)).toBe(secret);
  });

  it('hashes API keys with SHA-256 and verifies correctly', () => {
    const generated = generateApiKey('test');
    expect(generated.fullKey.startsWith('kn_test_')).toBe(true);
    expect(verifyApiKeyHash(generated.fullKey, generated.keyHash)).toBe(true);
    expect(verifyApiKeyHash('kn_test_wrong', generated.keyHash)).toBe(false);
  });

  it('enforces RBAC role permissions accurately', () => {
    expect(canManageWorkspaceSettings('Owner')).toBe(true);
    expect(canManageWorkspaceSettings('Administrator')).toBe(true);
    expect(canManageWorkspaceSettings('Developer')).toBe(false);
    expect(canManageIntegrationsAndKeys('Developer')).toBe(true);
    expect(canManageIntegrationsAndKeys('Agent')).toBe(false);
    expect(canSendMessages('Agent')).toBe(true);
    expect(canSendMessages('Viewer')).toBe(false);
  });

  it('blocks private/loopback/metadata SSRF webhook URLs and allows public HTTPS', async () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);

    const httpUrl = await validateSafeWebhookUrl('http://example.com/hook');
    expect(httpUrl.ok).toBe(false);

    const localhostUrl = await validateSafeWebhookUrl('https://localhost/hook');
    expect(localhostUrl.ok).toBe(false);

    const metadataUrl = await validateSafeWebhookUrl('https://169.254.169.254/latest/meta-data');
    expect(metadataUrl.ok).toBe(false);
  });

  it('rejects unauthenticated dashboard and REST API requests', async () => {
    const app = createKonnectorApp();
    const dashRes = await requestApp(app, 'POST', '/api/api-keys', { body: {} });
    expect(dashRes.status).toBe(401);

    const v1Res = await requestApp(app, 'GET', '/v1/integrations');
    expect(v1Res.status).toBe(401);
  });

  it('enforces workspace isolation, API key authentication, idempotency, and rate limiting on /v1/messages', async () => {
    const app = createKonnectorApp();
    const vault = getVault();

    // Provision Workspace A and Workspace B in vault
    const keyA = generateApiKey('test');
    vault.workspaces['ws_a'] = {
      id: 'ws_a',
      name: 'Alpha',
      slug: 'alpha',
      ownerId: 'uid_a',
      currency: 'ZAR',
      environmentMode: 'test',
      status: 'active',
      updatedAt: new Date().toISOString(),
    };
    vault.apiKeys['key_a'] = {
      id: 'key_a',
      workspaceId: 'ws_a',
      name: 'Alpha Key',
      environment: 'test',
      keyPrefix: keyA.keyPrefix,
      keyHash: keyA.keyHash,
      scopes: ['integrations:read', 'messages:write', 'messages:read'],
      ipAllowlist: [],
      status: 'active',
      createdBy: 'uid_a',
      createdAt: new Date().toISOString(),
    };

    vault.integrations['int_wa_a'] = {
      integrationId: 'int_wa_a',
      workspaceId: 'ws_a',
      provider: 'whatsapp',
      label: 'Alpha Test WA',
      mode: 'test',
      status: 'connected',
      onboardingMethod: 'test_simulation',
      wabaId: '111',
      phoneNumberId: '222',
      displayPhoneNumber: '+27820000000',
      metaAppId: '333',
      graphApiVersion: 'v22.0',
      encryptedAccessToken: encryptSecret('TEST_SIMULATION_TOKEN'),
      encryptedAppSecret: encryptSecret('app_secret_a'),
      updatedAt: new Date().toISOString(),
    };

    vault.integrations['int_wa_b'] = {
      ...vault.integrations['int_wa_a'],
      integrationId: 'int_wa_b',
      workspaceId: 'ws_b',
      phoneNumberId: '999',
    };
    vault.contacts['ws_a:cnt_27821234567'] = {
      id: 'cnt_27821234567', workspaceId: 'ws_a', name: 'Test recipient', phone: '+27821234567',
      optInStatus: 'opted_in', updatedAt: new Date().toISOString(),
    };
    vault.conversations['conv_a'] = {
      id: 'conv_a', workspaceId: 'ws_a', integrationId: 'int_wa_a', contactId: 'cnt_27821234567',
      contactName: 'Test recipient', contactPhone: '+27821234567', status: 'open',
      customerServiceWindowExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // 1. Cross-workspace integration access MUST fail with 404
    const crossTenant = await requestApp(app, 'GET', '/v1/integrations/int_wa_b', {
      headers: { Authorization: `Bearer ${keyA.fullKey}` },
    });
    expect(crossTenant.status).toBe(404);

    // 2. Send simulated test message with Idempotency-Key
    const send1 = await requestApp(app, 'POST', '/v1/messages', {
      headers: {
        Authorization: `Bearer ${keyA.fullKey}`,
        'Idempotency-Key': 'idem_001',
      },
      body: {
        channel: 'whatsapp',
        integrationId: 'int_wa_a',
        to: '+27821234567',
        type: 'text',
        content: { text: 'Hello from Konnector test' },
      },
    });
    expect(send1.status).toBe(202);
    expect((send1.json.data as { isSimulated: boolean }).isSimulated).toBe(true);

    // 3. Replay with same Idempotency-Key returns cached response
    const send2 = await requestApp(app, 'POST', '/v1/messages', {
      headers: {
        Authorization: `Bearer ${keyA.fullKey}`,
        'Idempotency-Key': 'idem_001',
      },
      body: {
        channel: 'whatsapp',
        integrationId: 'int_wa_a',
        to: '+27821234567',
        type: 'text',
        content: { text: 'Hello from Konnector test' },
      },
    });
    expect(send2.status).toBe(202);
    expect(send2.headers['x-idempotent-replay']).toBe('true');

    // 4. Rate limit enforcement after 60 requests
    for (let i = 0; i < 59; i++) {
      const r = await requestApp(app, 'GET', '/v1/integrations', {
        headers: { Authorization: `Bearer ${keyA.fullKey}` },
      });
      if (r.status === 429) break;
    }
    const overLimit = await requestApp(app, 'GET', '/v1/integrations', {
      headers: { Authorization: `Bearer ${keyA.fullKey}` },
    });
    expect(overLimit.status).toBe(429);
  });

  it('enforces WhatsApp 24-hour customer service window and builds Graph API payloads', async () => {
    const expired = new Date(Date.now() - 60_000).toISOString();
    const active = new Date(Date.now() + 60_000).toISOString();
    expect(isWithin24HourWindow(expired)).toBe(false);
    expect(isWithin24HourWindow(active)).toBe(true);

    const payload = buildWhatsAppGraphPayload({
      to: '+27821234567',
      type: 'interactive_buttons',
      content: {
        text: 'Confirm appointment?',
        buttons: [
          { id: 'yes', title: 'Yes' },
          { id: 'no', title: 'No' },
        ],
      },
    });
    expect(payload.type).toBe('interactive');

    // Verify 24h expired blocks free-form text on /v1/messages while template succeeds
    const app = createKonnectorApp();
    const vault = getVault();
    const key = generateApiKey('test');
    vault.apiKeys['key_w'] = {
      id: 'key_w',
      workspaceId: 'ws_w',
      name: 'Window Key',
      environment: 'test',
      keyPrefix: key.keyPrefix,
      keyHash: key.keyHash,
      scopes: ['messages:write'],
      ipAllowlist: [],
      status: 'active',
      createdBy: 'uid_w',
      createdAt: new Date().toISOString(),
    };
    vault.integrations['int_w'] = {
      integrationId: 'int_w',
      workspaceId: 'ws_w',
      provider: 'whatsapp',
      label: 'WA Window Test',
      mode: 'test',
      status: 'connected',
      onboardingMethod: 'test_simulation',
      wabaId: '1',
      phoneNumberId: '2',
      displayPhoneNumber: '+27820000001',
      metaAppId: '3',
      graphApiVersion: 'v22.0',
      encryptedAccessToken: encryptSecret('TEST_SIMULATION_TOKEN'),
      encryptedAppSecret: encryptSecret('secret_w'),
      updatedAt: new Date().toISOString(),
    };
    vault.conversations['conv_expired'] = {
      id: 'conv_expired',
      workspaceId: 'ws_w',
      integrationId: 'int_w',
      contactId: 'cnt_1',
      contactName: 'Client',
      contactPhone: '+27829998888',
      status: 'open',
      customerServiceWindowExpiresAt: expired,
      updatedAt: new Date().toISOString(),
    };
    vault.contacts['ws_w:cnt_27829998888'] = {
      id: 'cnt_1', workspaceId: 'ws_w', name: 'Client', phone: '+27829998888',
      optInStatus: 'opted_in', updatedAt: new Date().toISOString(),
    };

    const blocked = await requestApp(app, 'POST', '/v1/messages', {
      headers: { Authorization: `Bearer ${key.fullKey}` },
      body: {
        channel: 'whatsapp',
        integrationId: 'int_w',
        to: '+27829998888',
        type: 'text',
        content: { text: 'Free-form outside window' },
      },
    });
    expect(blocked.status).toBe(422);

    const allowedTpl = await requestApp(app, 'POST', '/v1/messages', {
      headers: { Authorization: `Bearer ${key.fullKey}` },
      body: {
        channel: 'whatsapp',
        integrationId: 'int_w',
        to: '+27829998888',
        type: 'template',
        content: { templateName: 'appointment_reminder', templateLanguage: 'en_US' },
      },
    });
    expect(allowedTpl.status).toBe(202);
  });

  it('verifies Meta webhook challenge, HMAC-SHA256 signatures, and deduplicates duplicate events', async () => {
    const app = createKonnectorApp();
    const vault = getVault();
    const appSecret = 'meta_test_secret_abc';
    process.env.META_APP_SECRET = appSecret;
    process.env.META_WEBHOOK_VERIFY_TOKEN = 'local-meta-test-token';
    vault.integrations['int_meta'] = {
      integrationId: 'int_meta',
      workspaceId: 'ws_meta',
      provider: 'whatsapp',
      label: 'Meta Webhook Test',
      mode: 'test',
      status: 'connected',
      onboardingMethod: 'manual',
      wabaId: 'waba_1',
      phoneNumberId: 'phone_12345',
      displayPhoneNumber: '+27821112222',
      metaAppId: 'app_1',
      graphApiVersion: 'v22.0',
      encryptedAccessToken: encryptSecret('TEST_SIMULATION_TOKEN'),
      encryptedAppSecret: encryptSecret(appSecret),
      updatedAt: new Date().toISOString(),
    };

    // GET challenge
    const verifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN || 'konnector_meta_verify_token';
    const challengeRes = await requestApp(
      app,
      'GET',
      `/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=123456789`
    );
    expect(challengeRes.status).toBe(200);
    expect(challengeRes.text).toBe('123456789');

    const webhookBody = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba_1',
          changes: [
            {
              value: {
                metadata: { phone_number_id: 'phone_12345' },
                contacts: [{ wa_id: '27825556666', profile: { name: 'Sipho' } }],
                messages: [
                  {
                    from: '27825556666',
                    id: 'wamid.inbound_unique_1',
                    timestamp: '1735689600',
                    type: 'text',
                    text: { body: 'Hi there!' },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const raw = JSON.stringify(webhookBody);
    const sig = `sha256=${crypto.createHmac('sha256', appSecret).update(raw).digest('hex')}`;
    expect(verifyMetaWebhookSignature(raw, sig, appSecret)).toBe(true);
    expect(verifyMetaWebhookSignature(raw, 'sha256=deadbeef', appSecret)).toBe(false);

    // Invalid signature rejected
    const badSigRes = await requestApp(app, 'POST', '/api/webhooks/meta', {
      headers: { 'X-Hub-Signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000' },
      body: webhookBody,
    });
    expect(badSigRes.status).toBe(401);

    // First valid delivery processes 1 event
    const okRes = await requestApp(app, 'POST', '/api/webhooks/meta', {
      headers: { 'X-Hub-Signature-256': sig },
      body: webhookBody,
    });
    expect(okRes.status).toBe(200);
    expect(okRes.json.processed).toBe(1);

    // Duplicate delivery safely ignored (0 processed)
    const dupRes = await requestApp(app, 'POST', '/api/webhooks/meta', {
      headers: { 'X-Hub-Signature-256': sig },
      body: webhookBody,
    });
    expect(dupRes.status).toBe(200);
    expect(dupRes.json.processed).toBe(0);

    // Adapter validation in test mode
    const val = await whatsappAdapter.validateConnection(
      { accessToken: 'TEST_SIMULATION_TOKEN', phoneNumberId: 'phone_12345' },
      'test'
    );
    expect(val.valid).toBe(true);
  });
});
