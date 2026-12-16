import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  API_KEY_SCOPES,
  BLUEPRINT_LIMITS,
  buildOpenApiSpec,
  canManageIntegrationsAndKeys,
  canManageWorkspaceSettings,
  canSendMessages,
  WEBHOOK_EVENTS,
} from '../src/shared/constants.ts';
import type { MessageType, WebhookEventType, WorkspaceRole } from '../src/shared/types.ts';
import { isWithin24HourWindow, whatsappAdapter } from './adapters/whatsappAdapter.ts';
import { isSuperAdminEmail, verifyBearerFirebaseToken, type VerifiedFirebaseUser } from './firebaseAuth.ts';
import {
  checkRateLimit,
  decryptSecret,
  encryptSecret,
  generateApiKey,
  generateWebhookSigningSecret,
  hashApiKey,
  validateSafeWebhookUrl,
  verifyMetaWebhookSignature,
} from './security.ts';
import { getMemberRoleFromVault, getVault, recordUsageInVault, saveVault, type StoredApiKey } from './vault.ts';
import { dispatchWorkspaceWebhooks, retryWebhookDeliveryNow } from './webhookDispatcher.ts';

interface RequestWithMeta extends Request {
  requestId?: string;
  rawBody?: Buffer;
  firebaseUser?: VerifiedFirebaseUser;
  apiKeyRecord?: StoredApiKey;
}

function sendJsonError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>
) {
  return res.status(status).json({
    error: {
      code,
      message,
      ...(details ? { details } : {}),
    },
    requestId: res.getHeader('X-Request-Id'),
  });
}

function parsePagination(query: Request['query']) {
  const limitRaw = Number(query.limit ?? 25);
  const offsetRaw = Number(query.offset ?? 0);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.floor(limitRaw)), 100) : 25;
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;
  return { limit, offset };
}

export function createKonnectorApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Request ID & Restricted CORS
  app.use((req: RequestWithMeta, res: Response, next: NextFunction) => {
    const reqId = `req_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    req.requestId = reqId;
    res.setHeader('X-Request-Id', reqId);

    const allowedOrigin = process.env.APP_URL?.trim();
    const origin = req.headers.origin;
    if (req.path.startsWith('/v1/') || req.path.startsWith('/api/v1/')) {
      // External developer API allows bearer-token requests without browser credential cookies
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
      }
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    } else if (origin && allowedOrigin && origin === allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  app.use(
    express.json({
      limit: '1mb',
      verify: (req: RequestWithMeta, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );

  // ---------------------------------------------------------------------------
  // Public Runtime Config & OpenAPI Specification (No secrets exposed)
  // ---------------------------------------------------------------------------
  app.get(['/api/health', '/v1/health', '/api/v1/health'], (_req: RequestWithMeta, res: Response) => {
    const vault = getVault();
    res.json({
      status: 'ok',
      service: 'konnector-gateway',
      version: 'v1',
      metaGraphApiVersion: vault.platformConfig.metaGraphApiVersion,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/config/public', (_req, res) => {
    const vault = getVault();
    res.json({
      apiBaseUrl: process.env.KONNECTOR_API_BASE_URL || 'https://europe-west1-bakayise-konnector.cloudfunctions.net/api/v1',
      metaGraphApiVersion: vault.platformConfig.metaGraphApiVersion,
      embeddedSignupEnabled: vault.platformConfig.embeddedSignupEnabled,
      billingEnabled: vault.platformConfig.billingEnabled,
      aiAgentsEnabled: vault.platformConfig.aiAgentsEnabled,
      metaAppIdConfigured: Boolean(process.env.META_APP_ID),
      embeddedSignupConfigIdConfigured: Boolean(process.env.META_EMBEDDED_SIGNUP_CONFIG_ID),
    });
  });

  app.get('/api/openapi.json', (_req, res) => {
    const baseUrl = process.env.KONNECTOR_API_BASE_URL || 'https://europe-west1-bakayise-konnector.cloudfunctions.net/api/v1';
    res.json(buildOpenApiSpec(baseUrl));
  });

  // ---------------------------------------------------------------------------
  // Meta Webhook Gateway (Verification + Signature Verified Ingestion)
  // ---------------------------------------------------------------------------
  app.get(['/api/webhooks/meta', '/v1/webhooks/meta'], (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const expectedToken = process.env.META_WEBHOOK_VERIFY_TOKEN || '';

    if (mode === 'subscribe' && token === expectedToken && typeof challenge === 'string') {
      return res.status(200).send(challenge);
    }
    return sendJsonError(res, 403, 'WEBHOOK_VERIFICATION_FAILED', 'Invalid Meta verify token.');
  });

  app.post(['/api/webhooks/meta', '/v1/webhooks/meta'], async (req: RequestWithMeta, res: Response) => {
    const signature = req.headers['x-hub-signature-256'] as string | undefined;
    // Authenticate the exact raw body before inspecting webhook data.
    const appSecret = process.env.META_APP_SECRET || '';
    if (!appSecret || !verifyMetaWebhookSignature(req.rawBody || Buffer.alloc(0), signature, appSecret)) {
      return sendJsonError(res, 401, 'INVALID_SIGNATURE', 'Webhook signature verification failed.');
    }

    const events = whatsappAdapter.parseWebhookPayload(req.body);
    if (events.length === 0) {
      // Dashboard generated sample payloads without a customer phone ID are acknowledged
      // but intentionally remain unassigned to any workspace.
      return res.status(200).json({ received: true, processed: 0, testOnly: true });
    }
    const vault = getVault();
    const entry = (req.body as { entry?: Array<{ id?: string }> })?.entry?.[0];
    const wabaId = typeof entry?.id === 'string' ? entry.id : '';
    const phoneNumberId = events[0].phoneNumberId;
    const matchingIntegrations = Object.values(vault.integrations).filter(
      (item) => item.provider === 'whatsapp' && item.wabaId === wabaId && item.phoneNumberId === phoneNumberId && item.status !== 'disconnected'
    );
    if (matchingIntegrations.length !== 1) {
      if (matchingIntegrations.length === 0) {
        return res.status(200).json({ received: true, processed: 0, testOnly: true });
      }
      return sendJsonError(res, 409, 'AMBIGUOUS_INTEGRATION', 'Webhook matches multiple integrations.');
    }
    const integration = matchingIntegrations[0];

    if (!integration) {
      return res.status(200).json({ received: true, processed: 0, reason: 'No active integration for phoneNumberId' });
    }

    let processed = 0;
    for (const evt of events) {
      if (vault.processedMetaEventIds.includes(evt.providerEventId)) {
        continue;
      }
      vault.processedMetaEventIds.push(evt.providerEventId);
      if (vault.processedMetaEventIds.length > 2000) {
        vault.processedMetaEventIds = vault.processedMetaEventIds.slice(-2000);
      }

      if (evt.isStatusUpdate && evt.statusUpdate) {
        const msg = Object.values(vault.messages).find(
          (m) => m.providerMessageId === evt.statusUpdate!.providerMessageId
        );
        if (msg) {
          msg.status = evt.statusUpdate.status;
          const webhookEvent: WebhookEventType =
            evt.statusUpdate.status === 'delivered'
              ? 'message.delivered'
              : evt.statusUpdate.status === 'read'
                ? 'message.read'
                : evt.statusUpdate.status === 'failed'
                  ? 'message.failed'
                  : 'message.sent';
          await dispatchWorkspaceWebhooks(integration.workspaceId, webhookEvent, {
            messageId: msg.id,
            providerMessageId: msg.providerMessageId,
            status: msg.status,
          });
        }
        processed += 1;
        continue;
      }

      // Inbound customer message
      const contactId = `cnt_${evt.from.replace(/[^a-zA-Z0-9]/g, '')}`;
      const existingContact = vault.contacts[`${integration.workspaceId}:${contactId}`];
      const normalizedText = (evt.text || '').trim().toUpperCase();
      const optOutTriggered = ['STOP', 'UNSUBSCRIBE', 'OPTOUT', 'OPT-OUT'].includes(normalizedText);
      const optInTriggered = ['START', 'SUBSCRIBE', 'OPTIN'].includes(normalizedText);

      const contact = {
        id: contactId,
        workspaceId: integration.workspaceId,
        name: evt.contactName || existingContact?.name || evt.from,
        phone: evt.from,
        optInStatus: optOutTriggered
          ? ('opted_out' as const)
          : optInTriggered
            ? ('opted_in' as const)
            : existingContact?.optInStatus || ('pending' as const),
        updatedAt: new Date().toISOString(),
      };
      vault.contacts[`${integration.workspaceId}:${contactId}`] = contact;

      const conversationId = `conv_${integration.integrationId}_${contactId}`;
      const windowExpires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      vault.conversations[conversationId] = {
        id: conversationId,
        workspaceId: integration.workspaceId,
        integrationId: integration.integrationId,
        contactId,
        contactName: contact.name,
        contactPhone: contact.phone,
        status: 'open',
        customerServiceWindowExpiresAt: windowExpires,
        lastMessagePreview: evt.text?.slice(0, 140) || '[Media message]',
        updatedAt: new Date().toISOString(),
      };

      const messageId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      vault.messages[messageId] = {
        id: messageId,
        workspaceId: integration.workspaceId,
        integrationId: integration.integrationId,
        conversationId,
        direction: 'inbound',
        type: evt.type,
        text: evt.text,
        to: integration.displayPhoneNumber,
        from: evt.from,
        status: 'delivered',
        providerMessageId: evt.providerEventId,
        isSimulated: false,
        createdAt: evt.timestampIso,
      };

      recordUsageInVault({
        workspaceId: integration.workspaceId,
        channel: 'whatsapp',
        category: 'SERVICE',
        incomingMessages: 1,
        isSimulated: false,
      });

      await dispatchWorkspaceWebhooks(integration.workspaceId, 'message.received', {
        messageId,
        conversationId,
        integrationId: integration.integrationId,
        from: evt.from,
        type: evt.type,
        text: evt.text,
        optInStatus: contact.optInStatus,
        customerServiceWindowExpiresAt: windowExpires,
      });

      processed += 1;
    }

    saveVault();
    return res.status(200).json({ received: true, processed });
  });

  // Deliberately disabled: the former prototype returned a fabricated confirmation
  // without validating Meta's signed_request or creating a deletion request.
  app.post('/api/webhooks/data-deletion', (_req, res) => {
    return res.status(501).json({
      error: 'META_DATA_DELETION_CALLBACK_DISABLED',
      message: 'The signed-request and status callback contract must be verified before configuration.',
    });
  });

  // ---------------------------------------------------------------------------
  // Dashboard Auth Middleware (Firebase ID Token Verification)
  // ---------------------------------------------------------------------------
  async function requireFirebaseUser(req: RequestWithMeta, res: Response, next: NextFunction) {
    const user = await verifyBearerFirebaseToken(req.headers.authorization);
    if (!user) {
      return sendJsonError(res, 401, 'UNAUTHORIZED', 'Valid Firebase ID token is required.');
    }
    if (!user.emailVerified) {
      return sendJsonError(res, 403, 'EMAIL_NOT_VERIFIED', 'Please verify your email address before modifying workspace resources.');
    }
    req.firebaseUser = user;
    next();
  }

  function assertWorkspaceRole(
    workspaceId: string,
    uid: string,
    checker: (role?: WorkspaceRole | null) => boolean,
    userEmail?: string | null,
    emailVerified?: boolean
  ): { allowed: true; role: WorkspaceRole | 'SuperAdmin' } | { allowed: false } {
    if (isSuperAdminEmail(userEmail, emailVerified)) {
      return { allowed: true, role: 'SuperAdmin' };
    }
    const role = getMemberRoleFromVault(workspaceId, uid);
    if (!checker(role)) {
      return { allowed: false };
    }
    return { allowed: true, role: role! };
  }

  // Sync authenticated workspace / membership state from client Firestore session to server vault
  const syncSchema = z.object({
    workspace: z.object({
      id: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX).max(128),
      name: z.string().min(2).max(100),
      slug: z.string().regex(BLUEPRINT_LIMITS.SLUG_REGEX).max(80),
      ownerId: z.string().min(1).max(128),
      currency: z.enum(['ZAR', 'USD']),
      environmentMode: z.enum(['development', 'test', 'production']),
      status: z.enum(['active', 'pending_approval', 'suspended']),
    }),
    role: z.enum(['Owner', 'Administrator', 'Developer', 'Agent', 'Viewer']),
    templates: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']),
          language: z.string(),
          bodyText: z.string(),
          status: z.enum(['APPROVED', 'PENDING', 'REJECTED', 'DRAFT']),
        })
      )
      .optional(),
  });

  app.post('/api/workspace/sync', requireFirebaseUser, (req: RequestWithMeta, res: Response) => {
    const parsed = syncSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'Invalid workspace sync payload.', {
        issues: parsed.error.issues,
      });
    }

    const user = req.firebaseUser!;
    const { workspace, role, templates } = parsed.data;
    const vault = getVault();
    const existingWs = vault.workspaces[workspace.id];

    // Prevent arbitrary hijack of an existing workspace by non-members
    const existingMember = vault.memberships[`${workspace.id}:${user.uid}`];
    if (existingWs && existingWs.ownerId !== user.uid && !existingMember && !isSuperAdminEmail(user.email, user.emailVerified)) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'You are not a member of this workspace.');
    }

    vault.workspaces[workspace.id] = {
      ...workspace,
      updatedAt: new Date().toISOString(),
    };
    vault.memberships[`${workspace.id}:${user.uid}`] = {
      workspaceId: workspace.id,
      uid: user.uid,
      role: workspace.ownerId === user.uid ? 'Owner' : existingMember?.role || role,
    };

    if (templates) {
      for (const tpl of templates) {
        vault.templates[`${workspace.id}:${tpl.id}`] = {
          ...tpl,
          workspaceId: workspace.id,
          updatedAt: new Date().toISOString(),
        };
      }
    }

    saveVault();

    const wsIntegrations = Object.values(vault.integrations)
      .filter((i) => i.workspaceId === workspace.id)
      .map(({ encryptedAccessToken: _a, encryptedAppSecret: _s, ...safe }) => safe);
    const wsDeliveries = vault.webhookDeliveries.filter((d) => d.workspaceId === workspace.id).slice(0, 50);
    const wsMessages = Object.values(vault.messages).filter((m) => m.workspaceId === workspace.id).slice(-100);
    const wsConversations = Object.values(vault.conversations).filter((c) => c.workspaceId === workspace.id);
    const wsUsage = Object.values(vault.usage).filter((u) => u.workspaceId === workspace.id);

    res.json({
      synced: true,
      integrations: wsIntegrations,
      webhookDeliveries: wsDeliveries,
      serverMessages: wsMessages,
      serverConversations: wsConversations,
      serverUsage: wsUsage,
    });
  });

  // Connect WhatsApp Cloud API (Method A: Manual connection or Test Simulation)
  const manualWhatsappSchema = z.object({
    workspaceId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX).max(128),
    integrationId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX).max(128),
    label: z.string().min(2).max(100),
    wabaId: z.string().min(2).max(128),
    phoneNumberId: z.string().min(2).max(128),
    metaAppId: z.string().min(2).max(128),
    accessToken: z.string().min(6).max(2048),
    appSecret: z.string().min(6).max(512),
    mode: z.enum(['development', 'test', 'production']),
    graphApiVersion: z.string().min(2).max(16).optional(),
  });

  app.post('/api/integrations/whatsapp/manual', requireFirebaseUser, async (req: RequestWithMeta, res: Response) => {
    const parsed = manualWhatsappSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'Invalid WhatsApp connection parameters.');
    }

    const user = req.firebaseUser!;
    const data = parsed.data;
    const access = assertWorkspaceRole(
      data.workspaceId,
      user.uid,
      canManageIntegrationsAndKeys,
      user.email,
      user.emailVerified
    );
    if (!access.allowed) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'Developer, Administrator, or Owner role required.');
    }

    const graphApiVersion = data.graphApiVersion || getVault().platformConfig.metaGraphApiVersion;
    const validation = await whatsappAdapter.validateConnection(
      {
        accessToken: data.accessToken,
        appSecret: data.appSecret,
        phoneNumberId: data.phoneNumberId,
        wabaId: data.wabaId,
        metaAppId: data.metaAppId,
        graphApiVersion,
      },
      data.mode
    );

    if (!validation.valid) {
      return sendJsonError(
        res,
        422,
        'META_VALIDATION_FAILED',
        validation.errorMessage || 'Meta Graph API rejected the supplied WhatsApp credentials.'
      );
    }

    const vault = getVault();
    const record = {
      integrationId: data.integrationId,
      workspaceId: data.workspaceId,
      provider: 'whatsapp' as const,
      label: data.label,
      mode: data.mode,
      status: 'connected' as const,
      onboardingMethod: (data.mode === 'test' && data.accessToken === 'TEST_SIMULATION_TOKEN'
        ? 'test_simulation'
        : 'manual') as 'manual' | 'test_simulation',
      wabaId: data.wabaId,
      phoneNumberId: data.phoneNumberId,
      displayPhoneNumber: validation.displayPhoneNumber || data.phoneNumberId,
      metaAppId: data.metaAppId,
      graphApiVersion,
      encryptedAccessToken: encryptSecret(data.accessToken),
      encryptedAppSecret: encryptSecret(data.appSecret),
      updatedAt: new Date().toISOString(),
    };

    vault.integrations[data.integrationId] = record;
    saveVault();

    await dispatchWorkspaceWebhooks(data.workspaceId, 'integration.connected', {
      integrationId: data.integrationId,
      provider: 'whatsapp',
      mode: data.mode,
      displayPhoneNumber: record.displayPhoneNumber,
    });

    // Never return encrypted or plaintext tokens/secrets
    const { encryptedAccessToken: _a, encryptedAppSecret: _s, ...safeResponse } = record;
    res.status(201).json({
      integration: safeResponse,
      validation,
    });
  });

  // Connect WhatsApp Cloud API (Method B: Meta Embedded Signup — Feature Flagged)
  app.post('/api/integrations/whatsapp/embedded-signup/exchange', requireFirebaseUser, async (req: RequestWithMeta, res: Response) => {
    const vault = getVault();
    if (!vault.platformConfig.embeddedSignupEnabled) {
      return sendJsonError(
        res,
        403,
        'EMBEDDED_SIGNUP_DISABLED',
        'Meta Embedded Signup is currently disabled via feature flag pending Meta App Review & Tech Provider onboarding.'
      );
    }

    const schema = z.object({
      workspaceId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX),
      code: z.string().min(6),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'Valid authorization code and workspaceId required.');
    }

    const metaAppId = process.env.META_APP_ID;
    const metaAppSecret = process.env.META_APP_SECRET;
    if (!metaAppId || !metaAppSecret) {
      return sendJsonError(
        res,
        503,
        'META_ENV_NOT_CONFIGURED',
        'META_APP_ID and META_APP_SECRET must be configured on the server before Embedded Signup code exchange can execute.'
      );
    }

    const version = vault.platformConfig.metaGraphApiVersion;
    const tokenUrl = `https://graph.facebook.com/${version}/oauth/access_token?client_id=${encodeURIComponent(metaAppId)}&client_secret=${encodeURIComponent(metaAppSecret)}&code=${encodeURIComponent(parsed.data.code)}`;
    const tokenRes = await fetch(tokenUrl);
    const tokenData = (await tokenRes.json()) as { access_token?: string; error?: { message?: string } };
    if (!tokenRes.ok || !tokenData.access_token) {
      return sendJsonError(
        res,
        502,
        'META_OAUTH_EXCHANGE_FAILED',
        tokenData.error?.message || 'Failed to exchange Embedded Signup authorization code.'
      );
    }

    res.json({
      exchanged: true,
      message: 'Token exchanged securely on backend. Proceed to WABA & phone number subscription.',
    });
  });

  app.post('/api/integrations/whatsapp/:integrationId/validate', requireFirebaseUser, async (req: RequestWithMeta, res: Response) => {
    const vault = getVault();
    const integration = vault.integrations[req.params.integrationId];
    if (!integration) {
      return sendJsonError(res, 404, 'INTEGRATION_NOT_FOUND', 'No stored integration credentials found on server.');
    }

    const user = req.firebaseUser!;
    const access = assertWorkspaceRole(
      integration.workspaceId,
      user.uid,
      canManageIntegrationsAndKeys,
      user.email,
      user.emailVerified
    );
    if (!access.allowed) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'Insufficient role permissions.');
    }

    const validation = await whatsappAdapter.validateConnection(
      {
        accessToken: decryptSecret(integration.encryptedAccessToken),
        appSecret: decryptSecret(integration.encryptedAppSecret),
        phoneNumberId: integration.phoneNumberId,
        wabaId: integration.wabaId,
        metaAppId: integration.metaAppId,
        graphApiVersion: integration.graphApiVersion,
      },
      integration.mode
    );

    res.json({ validation });
  });

  app.delete('/api/integrations/whatsapp/:integrationId', requireFirebaseUser, async (req: RequestWithMeta, res: Response) => {
    const vault = getVault();
    const integration = vault.integrations[req.params.integrationId];
    if (!integration) {
      return res.json({ disconnected: true });
    }
    const user = req.firebaseUser!;
    const access = assertWorkspaceRole(
      integration.workspaceId,
      user.uid,
      canManageWorkspaceSettings,
      user.email,
      user.emailVerified
    );
    if (!access.allowed) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'Owner or Administrator role required to disconnect.');
    }

    const workspaceId = integration.workspaceId;
    delete vault.integrations[req.params.integrationId];
    saveVault();

    await dispatchWorkspaceWebhooks(workspaceId, 'integration.disconnected', {
      integrationId: req.params.integrationId,
      provider: 'whatsapp',
    });

    res.json({ disconnected: true });
  });

  // Unified Inbox Outbound Send (checks opt-out & 24h window!)
  const sendMessageSchema = z.object({
    workspaceId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX),
    integrationId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX),
    conversationId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX),
    to: z.string().min(4).max(32),
    type: z.enum(['text', 'image', 'video', 'audio', 'document', 'location', 'interactive_buttons', 'interactive_list', 'template']),
    text: z.string().max(4096).optional(),
    templateName: z.string().max(128).optional(),
    templateLanguage: z.string().max(16).optional(),
    mediaUrl: z.string().max(1000).optional(),
    customerServiceWindowExpiresAt: z.string().optional(),
  });

  app.post('/api/messages/send', requireFirebaseUser, async (req: RequestWithMeta, res: Response) => {
    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'Invalid message payload.');
    }

    const user = req.firebaseUser!;
    const payload = parsed.data;
    const access = assertWorkspaceRole(payload.workspaceId, user.uid, canSendMessages, user.email, user.emailVerified);
    if (!access.allowed) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'Agent role or higher is required to send messages.');
    }

    const vault = getVault();
    const contactKey = `${payload.workspaceId}:cnt_${payload.to.replace(/[^a-zA-Z0-9]/g, '')}`;
    const contact = vault.contacts[contactKey];
    if (contact?.optInStatus !== 'opted_in') {
      return sendJsonError(res, 422, 'CONSENT_REQUIRED', 'Recorded recipient opt-in is required before messaging.');
    }

    if (payload.type !== 'template' && !isWithin24HourWindow(payload.customerServiceWindowExpiresAt)) {
      return sendJsonError(
        res,
        422,
        'WINDOW_EXPIRED_TEMPLATE_REQUIRED',
        'The 24-hour customer service window has expired. Send an approved message template to reopen the conversation.'
      );
    }

    const integration = vault.integrations[payload.integrationId];
    if (!integration || integration.workspaceId !== payload.workspaceId) {
      return sendJsonError(res, 404, 'INTEGRATION_NOT_FOUND', 'Connected WhatsApp integration credentials not found.');
    }

    const result = await whatsappAdapter.sendMessage(
      {
        accessToken: decryptSecret(integration.encryptedAccessToken),
        appSecret: decryptSecret(integration.encryptedAppSecret),
        phoneNumberId: integration.phoneNumberId,
        wabaId: integration.wabaId,
        graphApiVersion: integration.graphApiVersion,
      },
      {
        to: payload.to,
        type: payload.type as MessageType,
        content: {
          text: payload.text,
          mediaUrl: payload.mediaUrl,
          templateName: payload.templateName,
          templateLanguage: payload.templateLanguage,
        },
      },
      integration.mode
    );

    const messageId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    vault.messages[messageId] = {
      id: messageId,
      workspaceId: payload.workspaceId,
      integrationId: payload.integrationId,
      conversationId: payload.conversationId,
      direction: 'outbound',
      type: payload.type,
      text: payload.text,
      templateName: payload.templateName,
      to: payload.to,
      from: integration.displayPhoneNumber,
      status: result.success ? 'sent' : 'failed',
      providerMessageId: result.providerMessageId,
      isSimulated: result.isSimulated,
      createdAt: new Date().toISOString(),
    };

    recordUsageInVault({
      workspaceId: payload.workspaceId,
      channel: 'whatsapp',
      category: payload.type === 'template' ? 'UTILITY' : 'SERVICE',
      outgoingMessages: 1,
      deliveredMessages: result.success ? 1 : 0,
      failedMessages: result.success ? 0 : 1,
      isSimulated: result.isSimulated,
    });
    saveVault();

    if (result.success) {
      await dispatchWorkspaceWebhooks(payload.workspaceId, 'message.sent', {
        messageId,
        providerMessageId: result.providerMessageId,
        to: payload.to,
        type: payload.type,
        isSimulated: result.isSimulated,
      });
      return res.status(200).json({
        success: true,
        messageId,
        providerMessageId: result.providerMessageId,
        isSimulated: result.isSimulated,
        status: 'sent',
      });
    }

    await dispatchWorkspaceWebhooks(payload.workspaceId, 'message.failed', {
      messageId,
      to: payload.to,
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
    });
    return sendJsonError(res, 502, result.errorCode || 'DELIVERY_FAILED', result.errorMessage || 'Provider failed to send message.');
  });

  // Explicitly labeled Inbound Simulation for Test / Meta App Review Workspaces
  app.post('/api/messages/simulate-inbound', requireFirebaseUser, async (req: RequestWithMeta, res: Response) => {
    const schema = z.object({
      workspaceId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX),
      integrationId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX),
      from: z.string().min(4).max(32),
      contactName: z.string().min(1).max(120),
      text: z.string().min(1).max(4096),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'Invalid simulation payload.');
    }

    const user = req.firebaseUser!;
    const { workspaceId, integrationId, from, contactName, text } = parsed.data;
    const access = assertWorkspaceRole(workspaceId, user.uid, canSendMessages, user.email, user.emailVerified);
    if (!access.allowed) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'Workspace membership required.');
    }

    const vault = getVault();
    const integration = vault.integrations[integrationId];
    if (!integration || integration.workspaceId !== workspaceId) {
      return sendJsonError(res, 404, 'INTEGRATION_NOT_FOUND', 'Connect a WhatsApp test integration first.');
    }

    const windowExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const messageId = `msg_sim_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const providerMessageId = `wamid.sim_in_${crypto.randomBytes(8).toString('hex')}`;

    recordUsageInVault({
      workspaceId,
      channel: 'whatsapp',
      category: 'SERVICE',
      incomingMessages: 1,
      isSimulated: true,
    });

    await dispatchWorkspaceWebhooks(workspaceId, 'message.received', {
      messageId,
      providerMessageId,
      integrationId,
      from,
      contactName,
      text,
      isSimulated: true,
      customerServiceWindowExpiresAt: windowExpiresAt,
    });

    res.status(200).json({
      simulated: true,
      messageId,
      providerMessageId,
      customerServiceWindowExpiresAt: windowExpiresAt,
    });
  });

  // API Key Management (SHA-256 hashed, full key shown ONCE)
  const createKeySchema = z.object({
    workspaceId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX),
    keyId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX),
    name: z.string().min(2).max(80),
    environment: z.enum(['test', 'production']),
    scopes: z.array(z.enum(API_KEY_SCOPES)).min(1),
    ipAllowlist: z.array(z.string().max(64)).max(20).optional(),
    expiresAt: z.string().optional(),
  });

  app.post('/api/api-keys', requireFirebaseUser, (req: RequestWithMeta, res: Response) => {
    const parsed = createKeySchema.safeParse(req.body);
    if (!parsed.success) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'Invalid API key parameters.');
    }
    const user = req.firebaseUser!;
    const data = parsed.data;
    const access = assertWorkspaceRole(
      data.workspaceId,
      user.uid,
      canManageIntegrationsAndKeys,
      user.email,
      user.emailVerified
    );
    if (!access.allowed) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'Developer role or higher required to create API keys.');
    }

    const { fullKey, keyPrefix, keyHash } = generateApiKey(data.environment);
    const vault = getVault();
    const record: StoredApiKey = {
      id: data.keyId,
      workspaceId: data.workspaceId,
      name: data.name,
      environment: data.environment,
      keyPrefix,
      keyHash,
      scopes: data.scopes,
      ipAllowlist: data.ipAllowlist || [],
      status: 'active',
      expiresAt: data.expiresAt,
      createdBy: user.uid,
      createdAt: new Date().toISOString(),
    };
    vault.apiKeys[data.keyId] = record;
    saveVault();

    res.status(201).json({
      id: record.id,
      keyPrefix: record.keyPrefix,
      fullKey, // Returned ONCE at creation time
      warning: 'Store this API key securely now. Konnector only stores a cryptographic SHA-256 hash and cannot display it again.',
    });
  });

  app.post('/api/api-keys/:keyId/rotate', requireFirebaseUser, (req: RequestWithMeta, res: Response) => {
    const vault = getVault();
    const existing = vault.apiKeys[req.params.keyId];
    if (!existing) {
      return sendJsonError(res, 404, 'API_KEY_NOT_FOUND', 'API key not found on server.');
    }
    const user = req.firebaseUser!;
    const access = assertWorkspaceRole(
      existing.workspaceId,
      user.uid,
      canManageIntegrationsAndKeys,
      user.email,
      user.emailVerified
    );
    if (!access.allowed) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'Insufficient permissions to rotate API key.');
    }

    const { fullKey, keyPrefix, keyHash } = generateApiKey(existing.environment);
    existing.keyPrefix = keyPrefix;
    existing.keyHash = keyHash;
    existing.status = 'active';
    saveVault();

    res.json({
      id: existing.id,
      keyPrefix,
      fullKey,
    });
  });

  app.delete('/api/api-keys/:keyId', requireFirebaseUser, (req: RequestWithMeta, res: Response) => {
    const vault = getVault();
    const existing = vault.apiKeys[req.params.keyId];
    if (!existing) {
      return res.json({ revoked: true });
    }
    const user = req.firebaseUser!;
    const access = assertWorkspaceRole(
      existing.workspaceId,
      user.uid,
      canManageIntegrationsAndKeys,
      user.email,
      user.emailVerified
    );
    if (!access.allowed) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'Insufficient permissions to revoke API key.');
    }
    existing.status = 'revoked';
    saveVault();
    res.json({ revoked: true });
  });

  // Outgoing Client Webhooks (SSRF Guarded + HMAC Signing)
  const createWebhookSchema = z.object({
    workspaceId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX),
    webhookId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX),
    url: z.string().min(10).max(500),
    description: z.string().max(200).optional(),
    events: z.array(z.enum(WEBHOOK_EVENTS.map((e) => e.id) as [WebhookEventType, ...WebhookEventType[]])).min(1),
  });

  app.post('/api/webhooks', requireFirebaseUser, async (req: RequestWithMeta, res: Response) => {
    const parsed = createWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'Invalid webhook configuration.');
    }

    const user = req.firebaseUser!;
    const data = parsed.data;
    const access = assertWorkspaceRole(
      data.workspaceId,
      user.uid,
      canManageIntegrationsAndKeys,
      user.email,
      user.emailVerified
    );
    if (!access.allowed) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'Developer role or higher required.');
    }

    const safeCheck = await validateSafeWebhookUrl(data.url);
    if (!safeCheck.ok) {
      return sendJsonError(res, 422, 'SSRF_BLOCKED', safeCheck.reason);
    }

    const { secret, hint } = generateWebhookSigningSecret();
    const vault = getVault();
    const now = new Date().toISOString();
    vault.webhooks[data.webhookId] = {
      id: data.webhookId,
      workspaceId: data.workspaceId,
      url: safeCheck.url.toString(),
      description: data.description,
      events: data.events,
      enabled: true,
      encryptedSigningSecret: encryptSecret(secret),
      signingSecretHint: hint,
      createdBy: user.uid,
      createdAt: now,
      updatedAt: now,
    };
    saveVault();

    res.status(201).json({
      id: data.webhookId,
      signingSecret: secret,
      signingSecretHint: hint,
    });
  });

  app.post('/api/webhooks/:webhookId/test', requireFirebaseUser, async (req: RequestWithMeta, res: Response) => {
    const vault = getVault();
    const endpoint = vault.webhooks[req.params.webhookId];
    if (!endpoint) {
      return sendJsonError(res, 404, 'WEBHOOK_NOT_FOUND', 'Webhook endpoint not registered on server.');
    }
    const user = req.firebaseUser!;
    const access = assertWorkspaceRole(
      endpoint.workspaceId,
      user.uid,
      canManageIntegrationsAndKeys,
      user.email,
      user.emailVerified
    );
    if (!access.allowed) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'Insufficient permissions.');
    }

    const deliveries = await dispatchWorkspaceWebhooks(endpoint.workspaceId, endpoint.events[0] || 'message.received', {
      testEvent: true,
      webhookId: endpoint.id,
      note: 'Synthetic test payload dispatched from Konnector dashboard.',
    });
    res.json({ deliveries });
  });

  app.post('/api/webhooks/deliveries/:deliveryId/retry', requireFirebaseUser, async (req: RequestWithMeta, res: Response) => {
    const vault = getVault();
    const delivery = vault.webhookDeliveries.find((d) => d.id === req.params.deliveryId);
    if (!delivery) {
      return sendJsonError(res, 404, 'DELIVERY_NOT_FOUND', 'Delivery record not found.');
    }
    const user = req.firebaseUser!;
    const access = assertWorkspaceRole(
      delivery.workspaceId,
      user.uid,
      canManageIntegrationsAndKeys,
      user.email,
      user.emailVerified
    );
    if (!access.allowed) {
      return sendJsonError(res, 403, 'FORBIDDEN', 'Insufficient permissions.');
    }

    const updated = await retryWebhookDeliveryNow(delivery.id);
    res.json({ delivery: updated });
  });

  // ---------------------------------------------------------------------------
  // Super Administrator Routes (Strictly Enforced Server-Side)
  // ---------------------------------------------------------------------------
  app.get('/api/admin/overview', requireFirebaseUser, (req: RequestWithMeta, res: Response) => {
    const user = req.firebaseUser!;
    if (!isSuperAdminEmail(user.email, user.emailVerified)) {
      return sendJsonError(res, 403, 'ADMIN_REQUIRED', 'Super Administrator privileges are required.');
    }
    const vault = getVault();
    const integrations = Object.values(vault.integrations).map(
      ({ encryptedAccessToken: _a, encryptedAppSecret: _s, ...safe }) => safe
    );
    const failedDeliveries = vault.webhookDeliveries.filter((d) => d.status === 'failed');
    res.json({
      platformConfig: vault.platformConfig,
      workspaces: Object.values(vault.workspaces),
      integrations,
      totalApiKeys: Object.keys(vault.apiKeys).length,
      failedWebhookDeliveries: failedDeliveries.slice(0, 50),
      usageSummary: Object.values(vault.usage),
    });
  });

  app.post('/api/admin/flags', requireFirebaseUser, (req: RequestWithMeta, res: Response) => {
    const user = req.firebaseUser!;
    if (!isSuperAdminEmail(user.email, user.emailVerified)) {
      return sendJsonError(res, 403, 'ADMIN_REQUIRED', 'Super Administrator privileges are required.');
    }
    const schema = z.object({
      embeddedSignupEnabled: z.boolean().optional(),
      billingEnabled: z.boolean().optional(),
      aiAgentsEnabled: z.boolean().optional(),
      metaGraphApiVersion: z.string().min(2).max(16).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'Invalid platform flags payload.');
    }
    const vault = getVault();
    vault.platformConfig = {
      ...vault.platformConfig,
      ...parsed.data,
      updatedAt: new Date().toISOString(),
    };
    saveVault();
    res.json({ platformConfig: vault.platformConfig });
  });

  // ---------------------------------------------------------------------------
  // External Developer Versioned REST API (/v1/* and /api/v1/*)
  // ---------------------------------------------------------------------------
  function authenticateApiKey(requiredScope?: string) {
    return (req: RequestWithMeta, res: Response, next: NextFunction) => {
      const auth = req.headers.authorization;
      if (!auth || !auth.startsWith('Bearer ')) {
        return sendJsonError(res, 401, 'MISSING_API_KEY', 'Provide Authorization: Bearer <konnector_api_key>.');
      }
      const rawKey = auth.slice(7).trim();
      if (!rawKey.startsWith('kn_test_') && !rawKey.startsWith('kn_live_')) {
        return sendJsonError(res, 401, 'INVALID_API_KEY_FORMAT', 'API key must start with kn_test_ or kn_live_.');
      }

      const keyHash = hashApiKey(rawKey);
      const vault = getVault();
      const matched = Object.values(vault.apiKeys).find((k) => k.keyHash === keyHash);
      if (!matched || matched.status !== 'active') {
        return sendJsonError(res, 401, 'INVALID_OR_REVOKED_API_KEY', 'API key is invalid or revoked.');
      }

      if (matched.expiresAt && Date.parse(matched.expiresAt) < Date.now()) {
        matched.status = 'expired';
        saveVault();
        return sendJsonError(res, 401, 'API_KEY_EXPIRED', 'API key has expired.');
      }

      if (matched.ipAllowlist && matched.ipAllowlist.length > 0) {
        const callerIp = req.ip || '';
        if (!matched.ipAllowlist.includes(callerIp)) {
          return sendJsonError(res, 403, 'IP_NOT_ALLOWED', 'Request IP address is not in the key allowlist.');
        }
      }

      if (requiredScope && !matched.scopes.includes(requiredScope)) {
        return sendJsonError(res, 403, 'INSUFFICIENT_SCOPE', `API key lacks required scope: ${requiredScope}`);
      }

      const workspace = vault.workspaces[matched.workspaceId];
      if (workspace && workspace.status === 'suspended') {
        return sendJsonError(res, 403, 'WORKSPACE_SUSPENDED', 'Workspace is suspended.');
      }

      const rate = checkRateLimit(`apikey:${matched.id}`, 60, 60_000);
      res.setHeader('X-RateLimit-Limit', '60');
      res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
      if (!rate.allowed) {
        return sendJsonError(res, 429, 'RATE_LIMIT_EXCEEDED', 'Too many API requests. Retry after reset window.');
      }

      matched.lastUsedAt = new Date().toISOString();
      recordUsageInVault({ workspaceId: matched.workspaceId, apiRequests: 1 });
      req.apiKeyRecord = matched;
      next();
    };
  }

  const v1Router = express.Router();

  v1Router.get('/integrations', authenticateApiKey('integrations:read'), (req: RequestWithMeta, res: Response) => {
    const wsId = req.apiKeyRecord!.workspaceId;
    const { limit, offset } = parsePagination(req.query);
    const items = Object.values(getVault().integrations)
      .filter((i) => i.workspaceId === wsId)
      .map(({ encryptedAccessToken: _a, encryptedAppSecret: _s, ...safe }) => safe);
    res.json({
      data: items.slice(offset, offset + limit),
      pagination: { total: items.length, limit, offset },
    });
  });

  v1Router.get('/integrations/:id', authenticateApiKey('integrations:read'), (req: RequestWithMeta, res: Response) => {
    const wsId = req.apiKeyRecord!.workspaceId;
    const item = getVault().integrations[req.params.id];
    if (!item || item.workspaceId !== wsId) {
      return sendJsonError(res, 404, 'INTEGRATION_NOT_FOUND', 'Integration not found in this workspace.');
    }
    const { encryptedAccessToken: _a, encryptedAppSecret: _s, ...safe } = item;
    res.json({ data: safe });
  });

  const v1MessageSchema = z.object({
    channel: z.enum(['whatsapp']),
    integrationId: z.string().regex(BLUEPRINT_LIMITS.ID_REGEX),
    to: z.string().min(4).max(32),
    type: z.enum(['text', 'image', 'video', 'audio', 'document', 'location', 'interactive_buttons', 'interactive_list', 'template']),
    content: z.object({
      text: z.string().max(4096).optional(),
      mediaUrl: z.string().max(1000).optional(),
      caption: z.string().max(1024).optional(),
      filename: z.string().max(255).optional(),
      latitude: z.number().optional(),
      longitude: z.number().optional(),
      locationName: z.string().max(120).optional(),
      locationAddress: z.string().max(250).optional(),
      templateName: z.string().max(128).optional(),
      templateLanguage: z.string().max(16).optional(),
      templateParams: z.array(z.string().max(256)).optional(),
      buttons: z.array(z.object({ id: z.string(), title: z.string() })).optional(),
    }),
  });

  v1Router.post('/messages', authenticateApiKey('messages:write'), async (req: RequestWithMeta, res: Response) => {
    const wsId = req.apiKeyRecord!.workspaceId;
    const idempotencyKey = req.headers['idempotency-key'] as string | undefined;
    const vault = getVault();

    if (idempotencyKey) {
      const cacheKey = `${wsId}:${idempotencyKey}`;
      const cached = vault.idempotency[cacheKey];
      if (cached && cached.expiresAt > Date.now()) {
        res.setHeader('X-Idempotent-Replay', 'true');
        return res.status(cached.statusCode).json(cached.body);
      }
    }

    const parsed = v1MessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'Invalid message request body.', {
        issues: parsed.error.issues,
      });
    }

    const payload = parsed.data;
    const integration = vault.integrations[payload.integrationId];
    if (!integration || integration.workspaceId !== wsId) {
      return sendJsonError(res, 404, 'INTEGRATION_NOT_FOUND', 'Integration not found or belongs to another workspace.');
    }

    if (payload.type === 'text' && !payload.content.text) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'content.text is required for text messages.');
    }
    if (payload.type === 'template' && !payload.content.templateName) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'content.templateName is required for template messages.');
    }

    // Check contact opt-out and 24h customer service window when a conversation exists
    const contactKey = `${wsId}:cnt_${payload.to.replace(/[^a-zA-Z0-9]/g, '')}`;
    const contact = vault.contacts[contactKey];
    if (contact?.optInStatus !== 'opted_in') {
      return sendJsonError(res, 422, 'CONSENT_REQUIRED', 'A contact with recorded opt-in is required before messaging.');
    }

    const existingConv = Object.values(vault.conversations).find(
      (c) => c.workspaceId === wsId && c.contactPhone === payload.to && c.integrationId === integration.integrationId
    );
    if (payload.type !== 'template' && (!existingConv || !isWithin24HourWindow(existingConv.customerServiceWindowExpiresAt))) {
      return sendJsonError(
        res,
        422,
        'WINDOW_EXPIRED_TEMPLATE_REQUIRED',
        'Outside 24-hour customer service window; an approved template message is required.'
      );
    }

    const result = await whatsappAdapter.sendMessage(
      {
        accessToken: decryptSecret(integration.encryptedAccessToken),
        appSecret: decryptSecret(integration.encryptedAppSecret),
        phoneNumberId: integration.phoneNumberId,
        wabaId: integration.wabaId,
        graphApiVersion: integration.graphApiVersion,
      },
      {
        to: payload.to,
        type: payload.type,
        content: payload.content,
      },
      integration.mode
    );

    const messageId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const convId = existingConv?.id || `conv_${integration.integrationId}_${payload.to.replace(/[^a-zA-Z0-9]/g, '')}`;
    vault.messages[messageId] = {
      id: messageId,
      workspaceId: wsId,
      integrationId: integration.integrationId,
      conversationId: convId,
      direction: 'outbound',
      type: payload.type,
      text: payload.content.text,
      templateName: payload.content.templateName,
      to: payload.to,
      from: integration.displayPhoneNumber,
      status: result.success ? 'sent' : 'failed',
      providerMessageId: result.providerMessageId,
      isSimulated: result.isSimulated,
      createdAt: new Date().toISOString(),
    };

    recordUsageInVault({
      workspaceId: wsId,
      channel: 'whatsapp',
      category: payload.type === 'template' ? 'UTILITY' : 'SERVICE',
      outgoingMessages: 1,
      deliveredMessages: result.success ? 1 : 0,
      failedMessages: result.success ? 0 : 1,
      isSimulated: result.isSimulated,
    });

    const responseBody = result.success
      ? {
          data: {
            id: messageId,
            channel: payload.channel,
            integrationId: integration.integrationId,
            to: payload.to,
            type: payload.type,
            status: 'sent',
            providerMessageId: result.providerMessageId,
            isSimulated: result.isSimulated,
            createdAt: vault.messages[messageId].createdAt,
          },
          requestId: req.requestId,
        }
      : {
          error: {
            code: result.errorCode || 'DELIVERY_FAILED',
            message: result.errorMessage || 'Provider failed to send message.',
          },
          requestId: req.requestId,
        };

    const statusCode = result.success ? 202 : 502;
    if (idempotencyKey) {
      vault.idempotency[`${wsId}:${idempotencyKey}`] = {
        statusCode,
        body: responseBody,
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      };
    }
    saveVault();

    if (result.success) {
      await dispatchWorkspaceWebhooks(wsId, 'message.sent', {
        messageId,
        providerMessageId: result.providerMessageId,
        to: payload.to,
        isSimulated: result.isSimulated,
      });
    }

    return res.status(statusCode).json(responseBody);
  });

  v1Router.get('/messages/:id', authenticateApiKey('messages:read'), (req: RequestWithMeta, res: Response) => {
    const wsId = req.apiKeyRecord!.workspaceId;
    const msg = getVault().messages[req.params.id];
    if (!msg || msg.workspaceId !== wsId) {
      return sendJsonError(res, 404, 'MESSAGE_NOT_FOUND', 'Message not found in this workspace.');
    }
    res.json({ data: msg });
  });

  v1Router.get('/conversations', authenticateApiKey('conversations:read'), (req: RequestWithMeta, res: Response) => {
    const wsId = req.apiKeyRecord!.workspaceId;
    const { limit, offset } = parsePagination(req.query);
    const items = Object.values(getVault().conversations).filter((c) => c.workspaceId === wsId);
    res.json({ data: items.slice(offset, offset + limit), pagination: { total: items.length, limit, offset } });
  });

  v1Router.get('/contacts', authenticateApiKey('contacts:read'), (req: RequestWithMeta, res: Response) => {
    const wsId = req.apiKeyRecord!.workspaceId;
    const { limit, offset } = parsePagination(req.query);
    const items = Object.values(getVault().contacts).filter((c) => c.workspaceId === wsId);
    res.json({ data: items.slice(offset, offset + limit), pagination: { total: items.length, limit, offset } });
  });

  v1Router.get('/templates', authenticateApiKey('templates:read'), (req: RequestWithMeta, res: Response) => {
    const wsId = req.apiKeyRecord!.workspaceId;
    const { limit, offset } = parsePagination(req.query);
    const items = Object.values(getVault().templates).filter((t) => t.workspaceId === wsId);
    res.json({ data: items.slice(offset, offset + limit), pagination: { total: items.length, limit, offset } });
  });

  v1Router.post('/templates', authenticateApiKey('templates:write'), (req: RequestWithMeta, res: Response) => {
    const wsId = req.apiKeyRecord!.workspaceId;
    const schema = z.object({
      name: z.string().regex(BLUEPRINT_LIMITS.TEMPLATE_NAME_REGEX).min(2).max(128),
      category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']),
      language: z.string().min(2).max(16).default('en_US'),
      bodyText: z.string().min(1).max(1024),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'Invalid template definition.');
    }
    const id = `tpl_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const vault = getVault();
    const tpl = {
      id,
      workspaceId: wsId,
      ...parsed.data,
      status: 'PENDING' as const,
      updatedAt: new Date().toISOString(),
    };
    vault.templates[`${wsId}:${id}`] = tpl;
    saveVault();
    res.status(201).json({ data: tpl });
  });

  v1Router.get('/usage', authenticateApiKey('usage:read'), (req: RequestWithMeta, res: Response) => {
    const wsId = req.apiKeyRecord!.workspaceId;
    const items = Object.values(getVault().usage).filter((u) => u.workspaceId === wsId);
    res.json({ data: items });
  });

  v1Router.get('/webhooks', authenticateApiKey('webhooks:read'), (req: RequestWithMeta, res: Response) => {
    const wsId = req.apiKeyRecord!.workspaceId;
    const items = Object.values(getVault().webhooks)
      .filter((w) => w.workspaceId === wsId)
      .map(({ encryptedSigningSecret: _s, ...safe }) => safe);
    res.json({ data: items });
  });

  v1Router.post('/webhooks', authenticateApiKey('webhooks:write'), async (req: RequestWithMeta, res: Response) => {
    const wsId = req.apiKeyRecord!.workspaceId;
    const schema = z.object({
      url: z.string().min(10).max(500),
      description: z.string().max(200).optional(),
      events: z.array(z.enum(WEBHOOK_EVENTS.map((e) => e.id) as [WebhookEventType, ...WebhookEventType[]])).min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendJsonError(res, 400, 'VALIDATION_ERROR', 'Invalid webhook payload.');
    }
    const safeCheck = await validateSafeWebhookUrl(parsed.data.url);
    if (!safeCheck.ok) {
      return sendJsonError(res, 422, 'SSRF_BLOCKED', safeCheck.reason);
    }

    const id = `wh_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const { secret, hint } = generateWebhookSigningSecret();
    const now = new Date().toISOString();
    const vault = getVault();
    vault.webhooks[id] = {
      id,
      workspaceId: wsId,
      url: safeCheck.url.toString(),
      description: parsed.data.description,
      events: parsed.data.events,
      enabled: true,
      encryptedSigningSecret: encryptSecret(secret),
      signingSecretHint: hint,
      createdBy: req.apiKeyRecord!.id,
      createdAt: now,
      updatedAt: now,
    };
    saveVault();

    res.status(201).json({
      data: {
        id,
        url: safeCheck.url.toString(),
        events: parsed.data.events,
        enabled: true,
        signingSecret: secret,
        signingSecretHint: hint,
      },
    });
  });

  app.use('/v1', v1Router);
  app.use('/api/v1', v1Router);

  return app;
}
