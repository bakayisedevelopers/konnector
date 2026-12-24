import crypto from 'node:crypto';
import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { defineSecret } from 'firebase-functions/params';
import { onRequest } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import * as logger from 'firebase-functions/logger';
import { CloudTasksClient } from '@google-cloud/tasks';
import {
  canClaimPartnerAdded,
  classifyPartnerAdded,
  decryptCustomerToken,
  discoverCustomerPhoneNumbers,
  encryptCustomerToken,
  extractMetaChanges,
  extractPartnerAddedInfo,
  parseSecretBundle,
  privateCredentialDocumentPath,
  registerHostedMetaLanding,
  retrieveCustomerBusinessToken,
  safeMetaDocumentId,
  verifyMetaWebhookSignature,
} from './metaHostedSignup.js';
import { runRetentionSweep } from './retention.js';
import { accountDeletionMayProceed, hasRecentAuthTime, workspaceDeletionAuthorized } from './deletion.js';
import { consumeApiQuota, rateLimitsForPlan } from './rateLimit.js';
import { metaGraphRequest, normalizeMetaTemplate, sanitizeTemplateProviderText, templateStatusFromProvider, validateTemplateDraft, type MetaTemplate } from './metaTemplates.js';
import { billingAccountWorkspaceCollectionPath, isSuccessfulPaystackCharge, monthWindowInSouthAfrica, PAYG_MESSAGE_RATES_CENTS, paystackRequest, PaystackRequestError, previousMonthWindowInSouthAfrica, summarizeBillableMessages, summarizeOutstandingInvoices, timestampMillis } from './paygBilling.js';
import { planTemplateReconciliation, type ExistingTemplateRecord, type ProviderTemplateIdentity } from './templateReconciliation.js';
import { messageTypeForMime, validateWhatsAppMedia } from './metaMedia.js';
import { canStartCoexistenceSync, createSignupState, embeddedSignupEventMatchesMethod, embeddedSignupGraphVersion, exchangeEmbeddedSignupCode, graphVersionOrDefault, hashSignupState, isActiveMetaPhoneBindingFor, isEmbeddedSignupTestWorkspace, isMetaCoexistencePhoneReady, metaPhoneBindingConflicts, metaPhoneRegistrationAction, metaWabaBindingConflicts, normalizeEmbeddedSignupMode, parseEmbeddedSignupMessage, shouldPreserveExistingEmbeddedIntegration, signupStateIsUsable, uniqueMetaAssetWorkspace, validateEmbeddedSignupTokenInfo, validateRegistrationPin, validateSignupIdentifiers, type EmbeddedSignupConnectionMethod } from './metaJsSignup.js';
import { hasCurrentWhatsAppConsent } from './consent.js';
import { extractGrantedPermissions, INTERNAL_META_TEST_CONFIG_PATH, INTERNAL_META_TEST_INTEGRATION_ID, internalMetaConfigMatchesDocuments, internalMetaTestDocumentPaths, isCanonicalInternalMetaTestAsset, maskE164, normalizeE164, resolveInternalMetaWebhookTarget, resolveVerifiedInternalMetaBinding, sanitizeMetaError, validateInternalMetaAssetMembership, validateInternalMetaTestInput } from './metaInternalTest.js';
import { CANONICAL_META_REVIEW_WORKSPACE_ID, isCanonicalMetaReviewWorkspace, isEligibleExistingAuthUser, isMetaReviewMemberRole, metaReviewMembershipAuditAction, parseMetaReviewMemberIdentifier } from './metaReviewMembership.js';
import { encodeMetaWebhookTaskBody, findMetaContactByPhone, findMetaConversation, isCustomerServiceWindowActive, META_WEBHOOK_TASK_QUEUE_NAME, metaPhoneLookupVariants, metaWebhookCorrelationId, nextCustomerServiceWindow, normalizeMetaPhone, parseMetaMessageTimestamp, routedMessagesFromMetaChange, timestampToMillis } from './metaMessageRouting.js';
import { isConfiguredWhatsAppReplyRule, matchesWhatsAppReplyRule, whatsappAutomationRunId } from './whatsappAutomation.js';
export { syncBakayiseIdentityClaims } from './bakayiseIdentity.js';

initializeApp();
const db = getFirestore();
const CENTRAL_PROJECT_ID = 'bakayise-company';
const CENTRAL_VERIFIER_APP_NAME = 'bakayise-central-token-verifier';
// Public application identifier for the existing Konnector Meta app. Credentials
// remain in Secret Manager; this value is not a secret.
const META_APP_ID = process.env.META_APP_ID || '1477296877844693';
// This is the previously supplied hosted-flow configuration. It is inspected for
// diagnostics only and is never passed to the JavaScript SDK popup.
const META_HOSTED_CONFIGURATION_ID = process.env.META_EMBEDDED_SIGNUP_CONFIG_ID || '3153347924997522';
const centralVerifierApp = getApps().find((app) => app.name === CENTRAL_VERIFIER_APP_NAME)
  || initializeApp({ projectId: CENTRAL_PROJECT_ID }, CENTRAL_VERIFIER_APP_NAME);
const tasksClient = new CloudTasksClient();
const KONNECTOR_SECRETS = defineSecret('KONNECTOR_SECRETS');
const PLATFORM_ADMIN_EMAILS = new Set([
  'developer.obie@gmail.com',
  'bakayise.developers@gmail.com',
  ...(process.env.SUPER_ADMIN_EMAILS || '').split(','),
].map((email) => email.trim().toLowerCase()).filter(Boolean));
let runtimeSecretBundleCache: { value: Record<string, string>; expiresAt: number } | null = null;

async function getRuntimeSecretBundle(): Promise<Record<string, string>> {
  if (runtimeSecretBundleCache && runtimeSecretBundleCache.expiresAt > Date.now()) {
    return runtimeSecretBundleCache.value;
  }
  let bundleJson = '';
  try {
    bundleJson = KONNECTOR_SECRETS.value();
  } catch {
    // Local emulator runs may not bind the secret; only webhook verification has a legacy fallback.
  }
  if (bundleJson) {
    try {
      const bundle = parseSecretBundle(bundleJson);
      runtimeSecretBundleCache = { value: bundle, expiresAt: Date.now() + 60_000 };
      return bundle;
    } catch {
      runtimeSecretBundleCache = { value: {}, expiresAt: Date.now() + 15_000 };
      return {};
    }
  }
  runtimeSecretBundleCache = { value: {}, expiresAt: Date.now() + 15_000 };
  return {};
}

async function getRuntimeSecret(secretName: string): Promise<string> {
  const bundleValue = (await getRuntimeSecretBundle())[secretName];
  if (bundleValue) return bundleValue;
  // Local emulators may load a private .env file. Production functions must use the Secret Manager bundle only.
  return secretName === 'META_WEBHOOK_VERIFY_TOKEN' && process.env.FUNCTIONS_EMULATOR === 'true'
    ? process.env.META_WEBHOOK_VERIFY_TOKEN || ''
    : '';
}

const app = express();
// Meta history sync can send a large, user-authorized batch. Keep the ingress
// bounded, then move oversized individual changes to private Cloud Storage
// before placing a small reference on Cloud Tasks.
app.use(express.json({ limit: '20mb', verify: (req, _res, buf) => { (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));

// Neutral Meta-hosted redirect landing page. OAuth parameters are intentionally ignored.
registerHostedMetaLanding(app);

app.get('/api/config/public', (_req, res) => {
  const configSnapshotPromise = db.doc('platform_config/global').get().catch(() => null);
  void configSnapshotPromise.then((configSnapshot) => {
    const config = configSnapshot?.data() || {};
    res.json({
      apiBaseUrl: 'https://europe-west1-bakayise-konnector.cloudfunctions.net/api/v1',
      metaGraphApiVersion: process.env.META_GRAPH_API_VERSION || config.metaGraphApiVersion || 'v22.0',
      embeddedSignupEnabled: normalizeEmbeddedSignupMode(config.metaEmbeddedSignupMode) === 'internal_testing' && embeddedSignupServerGatesOpen(),
      embeddedSignupMode: normalizeEmbeddedSignupMode(config.metaEmbeddedSignupMode),
      billingEnabled: Boolean(config.billingEnabled),
      aiAgentsEnabled: Boolean(config.aiAgentsEnabled),
      metaAppIdConfigured: /^\d{5,32}$/.test(META_APP_ID),
      embeddedSignupConfigIdConfigured: /^\d{5,32}$/.test(process.env.META_EMBEDDED_SIGNUP_V4_CONFIG_ID || ''),
    });
  });
});

app.get('/api/openapi.json', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  return res.json({
    openapi: '3.1.0',
    info: { title: 'Konnector WhatsApp API', version: '1.0.0', description: 'Workspace scoped WhatsApp Cloud API messaging.' },
    servers: [{ url: 'https://europe-west1-bakayise-konnector.cloudfunctions.net/api/v1' }],
    paths: {
      '/health': { get: { summary: 'Check API availability', responses: { '200': { description: 'API is available.' } } } },
      '/messages': { post: {
        summary: 'Send a WhatsApp message', security: [{ KonnectorApiKey: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['integrationId', 'to', 'type', 'content'], properties: { integrationId: { type: 'string' }, to: { type: 'string', description: 'E.164 recipient already saved as an opted-in workspace contact.' }, type: { type: 'string', enum: ['text', 'template', 'image', 'video', 'audio', 'document'] }, content: { type: 'object' } } } } } },
        responses: { '202': { description: 'Message accepted by Meta.' }, '401': { description: 'API key is invalid.' }, '422': { description: 'Recipient consent, template, or customer service window requirement was not met.' } },
      } },
    },
    components: { securitySchemes: { KonnectorApiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'Konnector API key' } } },
  });
});

app.get('/api/admin/overview', async (req, res) => {
  if (!await requirePlatformAdmin(req, res)) return;
  const [platformSnapshot, workspaceSnapshot, apiKeyCount, failedDeliveries] = await Promise.all([
    db.doc('platform_config/global').get(),
    db.collection('workspaces').limit(50).get(),
    db.collectionGroup('api_keys').count().get().catch(() => null),
    db.collectionGroup('webhook_deliveries').where('status', '==', 'failed').limit(50).get().catch(() => null),
  ]);
  const platformConfig = platformSnapshot.data() || {};
  const workspaces = workspaceSnapshot.docs.map((snapshot) => {
    const value = snapshot.data();
    return {
      id: snapshot.id, name: value.name, slug: value.slug, ownerId: value.ownerId,
      currency: value.currency, environmentMode: value.environmentMode, status: value.status,
      isReviewWorkspace: value.isReviewWorkspace === true,
    };
  });
  return res.json({
    platformConfig: {
      id: 'global',
      embeddedSignupEnabled: false,
      billingEnabled: Boolean(platformConfig.billingEnabled),
      aiAgentsEnabled: Boolean(platformConfig.aiAgentsEnabled),
      metaGraphApiVersion: process.env.META_GRAPH_API_VERSION || platformConfig.metaGraphApiVersion || 'v22.0',
    },
    workspaces,
    integrations: [],
    totalApiKeys: apiKeyCount?.data().count || 0,
    failedWebhookDeliveries: (failedDeliveries?.docs || []).map((snapshot) => ({
      id: snapshot.id,
      workspaceId: snapshot.ref.parent.parent?.id || '',
      event: String(snapshot.get('event') || ''),
    })),
  });
});

app.post('/api/admin/flags', async (req, res) => {
  if (!await requirePlatformAdmin(req, res)) return;
  const value = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  if (typeof value.billingEnabled !== 'boolean' || typeof value.aiAgentsEnabled !== 'boolean' ||
      typeof value.metaGraphApiVersion !== 'string' || !/^v\d+\.\d+$/.test(value.metaGraphApiVersion)) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Platform settings are invalid.' } });
  }
  if (value.embeddedSignupEnabled === true) {
    return res.status(409).json({ error: { code: 'ONBOARDING_DISABLED', message: 'External customer onboarding remains disabled pending Meta approval.' } });
  }
  const platformConfig = {
    id: 'global',
    embeddedSignupEnabled: false,
    billingEnabled: value.billingEnabled,
    aiAgentsEnabled: value.aiAgentsEnabled,
    metaGraphApiVersion: value.metaGraphApiVersion,
    updatedAt: FieldValue.serverTimestamp(),
  };
  await db.doc('platform_config/global').set(platformConfig, { merge: true });
  return res.json({ platformConfig: { ...platformConfig, updatedAt: new Date().toISOString() } });
});

const EMBEDDED_SIGNUP_ACCESS_COLLECTION = 'meta_embedded_signup_access';
const embeddedSignupAccessId = (uid: string, workspaceId: string) => crypto.createHash('sha256').update(`${uid}:${workspaceId}`).digest('hex');

app.get('/api/admin/meta/embedded-signup/diagnostics', async (req, res) => {
  if (!await requirePlatformAdmin(req, res)) return;
  const [configSnapshot, allowlistSnapshot, sessionsSnapshot, connectionsSnapshot] = await Promise.all([
    db.doc('platform_config/global').get(),
    db.collection(EMBEDDED_SIGNUP_ACCESS_COLLECTION).orderBy('createdAt', 'desc').limit(100).get(),
    db.collection('meta_js_signup_sessions').orderBy('createdAt', 'desc').limit(25).get(),
    db.collectionGroup('integrations').where('onboardingMethod', '==', 'embedded_signup').limit(100).get(),
  ]);
  const config = configSnapshot.data() || {};
  const mode = normalizeEmbeddedSignupMode(config.metaEmbeddedSignupMode);
  const envGates = {
    jsSignupEnabled: process.env.META_JS_ES_ENABLED === 'true',
    internalTestEnabled: process.env.META_INTERNAL_ES_ENABLED === 'true',
    featureFlagEnabled: process.env.FEATURE_EMBEDDED_SIGNUP === 'true',
    productionEnabled: false,
    appReviewApproved: false,
  };
  const appId = META_APP_ID;
  const v4ConfigId = process.env.META_EMBEDDED_SIGNUP_V4_CONFIG_ID || '';
  const legacyHostedConfigId = META_HOSTED_CONFIGURATION_ID;
  const configurationLookup: Record<string, unknown> = /^\d{5,32}$/.test(v4ConfigId)
    ? {
      status: 'configured_manual_dashboard_confirmation',
      compatibility: 'Meta does not expose Login for Business configuration details through this Graph API endpoint. Confirm Embedded Signup v4 and session info version 3 in Meta Builder.',
    }
    : {
      status: 'v4_configuration_missing',
      compatibility: 'Set META_EMBEDDED_SIGNUP_V4_CONFIG_ID. The legacy hosted configuration ID is not used by the JavaScript SDK flow.',
    };
  let webhookConfiguration: Record<string, unknown> = { status: 'not_checked' };
  const appSecret = await getRuntimeSecret('META_APP_SECRET');
  if (/^\d{5,32}$/.test(appId) && appSecret) {
    const version = embeddedSignupGraphVersion(process.env.META_JS_ES_GRAPH_API_VERSION);
    try { webhookConfiguration = await readMetaEmbeddedWebhookReadiness(appId, version); }
    catch (error) {
      const safe = sanitizeMetaError(error, [appSecret, `${appId}|${appSecret}`]);
      webhookConfiguration = { status: 'lookup_failed', category: safe.category, httpStatus: safe.httpStatus, metaCode: safe.metaCode, metaSubcode: safe.metaSubcode };
    }
  }
  return res.json({
    mode,
    effectiveMode: mode === 'internal_testing' && embeddedSignupServerGatesOpen() ? 'internal_testing' : 'disabled',
    envGates,
    appIdConfigured: /^\d{5,32}$/.test(appId),
    appSecretAvailable: Boolean(appSecret),
    encryptionKeyAvailable: Boolean(await getRuntimeSecret('KONNECTOR_MASTER_KEY')),
    configurationIdConfigured: /^\d{5,32}$/.test(v4ConfigId),
    legacyHostedConfigurationIdConfigured: /^\d{5,32}$/.test(legacyHostedConfigId),
    graphApiVersion: embeddedSignupGraphVersion(process.env.META_JS_ES_GRAPH_API_VERSION),
    embeddedSignupVersion: 'v4',
    sessionInfoVersion: '3',
    configurationLookup,
    webhookConfiguration,
    accessGrants: allowlistSnapshot.docs.map((snapshot) => ({
      id: snapshot.id, uid: String(snapshot.get('uid') || ''), email: String(snapshot.get('email') || ''),
      workspaceId: String(snapshot.get('workspaceId') || ''), workspaceName: String(snapshot.get('workspaceName') || ''),
      createdAt: snapshot.get('createdAt')?.toDate?.()?.toISOString?.() || null,
    })),
    sessions: sessionsSnapshot.docs.map((snapshot) => ({
      status: String(snapshot.get('status') || 'unknown'), workspaceId: String(snapshot.get('workspaceId') || ''),
      userUid: String(snapshot.get('userUid') || ''), stage: String(snapshot.get('stage') || ''),
      connectionMethod: snapshot.get('connectionMethod') === 'whatsapp_business_app_coexistence' ? 'whatsapp_business_app_coexistence' : 'standard_cloud_api',
      errorCategory: typeof snapshot.get('errorCategory') === 'string' ? snapshot.get('errorCategory') : null,
      httpStatus: typeof snapshot.get('lastHttpStatus') === 'number' ? snapshot.get('lastHttpStatus') : null,
      metaCode: typeof snapshot.get('lastMetaCode') === 'number' ? snapshot.get('lastMetaCode') : null,
      metaSubcode: typeof snapshot.get('lastMetaSubcode') === 'number' ? snapshot.get('lastMetaSubcode') : null,
      createdAt: snapshot.get('createdAt')?.toDate?.()?.toISOString?.() || null,
      updatedAt: snapshot.get('updatedAt')?.toDate?.()?.toISOString?.() || null,
    })),
    connections: connectionsSnapshot.docs.map((snapshot) => ({
      integrationId: snapshot.id, workspaceId: snapshot.ref.parent.parent?.id || '',
      status: String(snapshot.get('status') || 'unknown'), healthStatus: String(snapshot.get('healthStatus') || 'unknown'),
      connectionMethod: String(snapshot.get('connectionMethod') || 'standard_cloud_api'),
      coexistenceStatus: String(snapshot.get('coexistenceStatus') || 'not_applicable'),
      coexistenceContactsSyncStatus: String(snapshot.get('coexistenceContactsSyncStatus') || 'not_requested'),
      coexistenceHistorySyncStatus: String(snapshot.get('coexistenceHistorySyncStatus') || 'not_requested'),
      credentialStatus: String(snapshot.get('credentialStatus') || 'unknown'), webhookSubscriptionStatus: String(snapshot.get('webhookSubscriptionStatus') || 'unknown'),
      templateSyncStatus: String(snapshot.get('templateSyncStatus') || 'unknown'),
      credentialsExpireAt: snapshot.get('credentialsExpiresAt')?.toDate?.()?.toISOString?.() || null,
    })),
  });
});

app.post('/api/admin/meta/embedded-signup/settings', async (req, res) => {
  const admin = await requirePlatformAdmin(req, res);
  if (!admin) return;
  const mode = normalizeEmbeddedSignupMode(req.body?.mode);
  if (mode === 'production') return res.status(409).json({ error: { code: 'PRODUCTION_ONBOARDING_BLOCKED', message: 'Production Embedded Signup remains disabled until business verification and Meta App Review approval are confirmed.' } });
  if (mode === 'internal_testing' && (!embeddedSignupServerGatesOpen() || !await getRuntimeSecret('META_APP_SECRET') || !await getRuntimeSecret('KONNECTOR_MASTER_KEY'))) {
    return res.status(409).json({ error: { code: 'INTERNAL_TEST_GATE_CLOSED', message: 'Internal test mode requires the server feature gates, Meta App ID and v4 config, Meta app secret, and credential encryption key.' } });
  }
  const reference = db.doc('platform_config/global');
  await reference.set({ metaEmbeddedSignupMode: mode, metaEmbeddedSignupModeChangedAt: FieldValue.serverTimestamp(), metaEmbeddedSignupModeChangedBy: admin.uid }, { merge: true });
  await db.collection('platform_audit_logs').add({ action: 'meta_embedded_signup.mode_changed', actorUid: admin.uid, mode, createdAt: FieldValue.serverTimestamp() });
  return res.json({ mode });
});

app.get('/api/admin/meta/embedded-signup/access', async (req, res) => {
  if (!await requirePlatformAdmin(req, res)) return;
  const snapshot = await db.collection(EMBEDDED_SIGNUP_ACCESS_COLLECTION).orderBy('createdAt', 'desc').limit(100).get();
  return res.json({ grants: snapshot.docs.map((item) => ({ id: item.id, uid: item.get('uid'), email: item.get('email'), workspaceId: item.get('workspaceId'), workspaceName: item.get('workspaceName'), createdAt: item.get('createdAt')?.toDate?.()?.toISOString?.() || null })) });
});

app.post('/api/admin/meta/embedded-signup/access', async (req, res) => {
  const admin = await requirePlatformAdmin(req, res);
  if (!admin) return;
  const uid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
  const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId.trim() : '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid) || !/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId)) return res.status(400).json({ error: { code: 'INVALID_ACCESS_TARGET', message: 'Enter a Firebase UID and test workspace ID.' } });
  let target;
  try { target = await getAuth().getUser(uid); }
  catch { return res.status(404).json({ error: { code: 'USER_NOT_FOUND', message: 'The Firebase user does not exist.' } }); }
  if (!target.email || target.emailVerified !== true || target.disabled) return res.status(409).json({ error: { code: 'USER_NOT_ELIGIBLE', message: 'The user must have an enabled Firebase account and verified email.' } });
  const workspaceRef = db.doc(`workspaces/${workspaceId}`);
  const [workspace, member] = await Promise.all([workspaceRef.get(), workspaceRef.collection('members').doc(uid).get()]);
  if (!workspace.exists || !isEmbeddedSignupTestWorkspace(workspace.data() || {})) return res.status(409).json({ error: { code: 'INTERNAL_TEST_WORKSPACE_REQUIRED', message: 'Internal Embedded Signup access can only be granted for an active test workspace.' } });
  if (!member.exists || !['Owner', 'Administrator', 'Developer'].includes(String(member.get('role')))) return res.status(409).json({ error: { code: 'WORKSPACE_MEMBERSHIP_REQUIRED', message: 'The user must already have workspace integration-management access. This grant does not add membership or change roles.' } });
  const id = embeddedSignupAccessId(uid, workspaceId);
  const grantRef = db.doc(`${EMBEDDED_SIGNUP_ACCESS_COLLECTION}/${id}`);
  const value = { uid, email: target.email, workspaceId, workspaceName: String(workspace.get('name') || '').slice(0, 120), createdAt: FieldValue.serverTimestamp(), createdByUid: admin.uid, active: true };
  await grantRef.set(value, { merge: true });
  await db.collection('platform_audit_logs').add({ action: 'meta_embedded_signup.access_granted', actorUid: admin.uid, targetUid: uid, workspaceId, createdAt: FieldValue.serverTimestamp() });
  return res.status(201).json({ grant: { id, uid, email: target.email, workspaceId, workspaceName: value.workspaceName } });
});

app.delete('/api/admin/meta/embedded-signup/access/:grantId', async (req, res) => {
  const admin = await requirePlatformAdmin(req, res);
  if (!admin) return;
  if (!/^[a-f0-9]{64}$/.test(req.params.grantId)) return res.status(400).json({ error: { code: 'INVALID_GRANT', message: 'Signup access grant is invalid.' } });
  const ref = db.doc(`${EMBEDDED_SIGNUP_ACCESS_COLLECTION}/${req.params.grantId}`);
  const grant = await ref.get();
  if (!grant.exists) return res.status(404).json({ error: { code: 'GRANT_NOT_FOUND', message: 'Signup access grant was not found.' } });
  await ref.delete();
  await db.collection('platform_audit_logs').add({ action: 'meta_embedded_signup.access_revoked', actorUid: admin.uid, targetUid: grant.get('uid'), workspaceId: grant.get('workspaceId'), createdAt: FieldValue.serverTimestamp() });
  return res.json({ revoked: true });
});

app.post('/api/admin/meta-test/workspace', async (req, res) => {
  const user = await requirePlatformAdmin(req, res);
  if (!user) return;
  const suffix = crypto.createHash('sha256').update(user.uid).digest('hex').slice(0, 24);
  const workspaceId = `review_${suffix}`;
  const workspaceRef = db.doc(`workspaces/${workspaceId}`);
  const memberRef = db.doc(`workspaces/${workspaceId}/members/${user.uid}`);
  const workspaceName = 'Konnector Meta Review Test Workspace';
  await db.runTransaction(async (transaction) => {
    const [workspace, member] = await Promise.all([transaction.get(workspaceRef), transaction.get(memberRef)]);
    if (workspace.exists && (workspace.get('ownerId') !== user.uid || workspace.get('isReviewWorkspace') !== true)) {
      throw new Error('REVIEW_WORKSPACE_CONFLICT');
    }
    const timestamp = FieldValue.serverTimestamp();
    if (!workspace.exists) transaction.create(workspaceRef, {
      id: workspaceId, name: workspaceName, slug: `meta-review-${suffix.slice(0, 12)}`,
      ownerId: user.uid, industry: 'Internal Meta review testing', country: 'ZA', currency: 'ZAR',
      environmentMode: 'test', status: 'active', isReviewWorkspace: true, dataRetentionDays: 365,
      apiRateLimitPlan: 'free', deletionStatus: 'active', createdAt: timestamp, updatedAt: timestamp,
    });
    if (!member.exists) transaction.create(memberRef, {
      uid: user.uid, workspaceId, displayName: user.name || user.email || 'Platform Administrator',
      ...(user.email ? { email: user.email } : {}), role: 'Owner', createdAt: timestamp, updatedAt: timestamp,
    });
  });
  return res.json({ workspace: { id: workspaceId, name: workspaceName, isReviewWorkspace: true } });
});

async function readCanonicalMetaReviewWorkspace() {
  const snapshot = await db.doc(`workspaces/${CANONICAL_META_REVIEW_WORKSPACE_ID}`).get();
  if (!snapshot.exists || !isCanonicalMetaReviewWorkspace(snapshot.id, snapshot.data() || {})) return null;
  return snapshot;
}

class WorkspaceMemberResolutionError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function resolveCentralWorkspaceMember(identifier: string, centralIdToken: string, actor: {
  email?: unknown;
  bakayiseEmail?: unknown;
  bakayiseUid?: unknown;
}) {
  if (!centralIdToken || centralIdToken.length > 10000) {
    throw new WorkspaceMemberResolutionError(401, 'CENTRAL_SESSION_REQUIRED', 'Sign in to Bakayise Central in this Admin session to add a Central-only account.');
  }

  let centralActor: DecodedIdToken;
  try {
    centralActor = await getAuth(centralVerifierApp).verifyIdToken(centralIdToken);
  } catch {
    throw new WorkspaceMemberResolutionError(401, 'CENTRAL_SESSION_INVALID', 'The Bakayise Central session could not be verified. Sign in to Central again and retry.');
  }
  const actorEmail = String(actor.email || actor.bakayiseEmail || '').trim().toLowerCase();
  const centralActorEmail = String(centralActor.email || '').trim().toLowerCase();
  const linkedCentralUid = typeof actor.bakayiseUid === 'string' ? actor.bakayiseUid : '';
  if (centralActor.email_verified !== true || !centralActorEmail
    || !actorEmail || centralActorEmail !== actorEmail
    || (linkedCentralUid && linkedCentralUid !== centralActor.uid)) {
    throw new WorkspaceMemberResolutionError(403, 'CENTRAL_SESSION_MISMATCH', 'The signed-in Konnector Admin and Bakayise Central accounts do not match.');
  }

  let response: globalThis.Response;
  try {
    response = await fetch(`https://${'us-central1'}-${CENTRAL_PROJECT_ID}.cloudfunctions.net/resolveKonnectorWorkspaceMember`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${centralIdToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ data: { identifier } }),
    });
  } catch {
    throw new WorkspaceMemberResolutionError(503, 'CENTRAL_LOOKUP_UNAVAILABLE', 'Bakayise Central could not be reached. No workspace access was changed.');
  }

  const payload = await response.json().catch(() => ({})) as {
    result?: Record<string, unknown>;
    data?: Record<string, unknown>;
    error?: { status?: string; message?: string };
  };
  if (!response.ok) {
    const centralStatus = String(payload.error?.status || '');
    if (centralStatus === 'NOT_FOUND') {
      throw new WorkspaceMemberResolutionError(404, 'CENTRAL_USER_NOT_FOUND', 'No Bakayise Central account matches that email or UID.');
    }
    if (centralStatus === 'FAILED_PRECONDITION' || centralStatus === 'ALREADY_EXISTS') {
      throw new WorkspaceMemberResolutionError(409, 'CENTRAL_IDENTITY_CONFLICT', 'The Central account is not eligible for this Konnector workspace or has a conflicting identity link. No workspace access was changed.');
    }
    if (centralStatus === 'PERMISSION_DENIED' || centralStatus === 'UNAUTHENTICATED') {
      throw new WorkspaceMemberResolutionError(403, 'CENTRAL_LOOKUP_FORBIDDEN', 'Bakayise Central could not authorize this workspace account lookup.');
    }
    throw new WorkspaceMemberResolutionError(503, 'CENTRAL_LOOKUP_FAILED', 'Bakayise Central could not verify the selected account. Try again.');
  }

  const identity = payload.result || payload.data;
  if (!identity
    || identity.identitySource !== 'bakayise-central'
    || identity.emailVerified !== true
    || typeof identity.centralUid !== 'string'
    || typeof identity.productUid !== 'string'
    || typeof identity.email !== 'string'
    || typeof identity.displayName !== 'string') {
    throw new WorkspaceMemberResolutionError(503, 'CENTRAL_LOOKUP_INVALID', 'Bakayise Central returned an invalid account confirmation. No workspace access was changed.');
  }
  return {
    uid: identity.productUid,
    centralUid: identity.centralUid,
    email: identity.email,
    displayName: identity.displayName,
    emailVerified: true,
    disabled: false,
    identitySource: 'bakayise-central' as const,
  };
}

app.get('/api/admin/meta-review/workspace-members', async (req, res) => {
  if (!await requirePlatformAdmin(req, res)) return;
  const workspace = await readCanonicalMetaReviewWorkspace();
  if (!workspace) {
    return res.status(404).json({ error: { code: 'META_REVIEW_WORKSPACE_UNAVAILABLE', message: 'The canonical Meta Review workspace is missing or inactive.' } });
  }
  const memberSnapshot = await workspace.ref.collection('members').get();
  const members = memberSnapshot.docs.map((document) => {
    const member = document.data();
    return {
      uid: document.id,
      email: typeof member.email === 'string' ? member.email : null,
      displayName: typeof member.displayName === 'string' ? member.displayName : document.id,
      role: typeof member.role === 'string' ? member.role : 'Viewer',
      isOwner: workspace.get('ownerId') === document.id || member.role === 'Owner',
      createdAt: member.createdAt?.toDate?.()?.toISOString?.() || null,
      updatedAt: member.updatedAt?.toDate?.()?.toISOString?.() || null,
    };
  }).sort((left, right) => left.displayName.localeCompare(right.displayName));
  return res.json({
    workspace: { id: workspace.id, name: String(workspace.get('name') || 'Konnector Meta Review Test Workspace') },
    ownerUid: String(workspace.get('ownerId') || ''),
    members,
  });
});

app.post('/api/admin/meta-review/workspace-members', async (req, res) => {
  const actor = await requirePlatformAdmin(req, res);
  if (!actor) return;
  const identifier = parseMetaReviewMemberIdentifier(req.body?.identifier);
  const role = req.body?.role;
  if (!identifier || !isMetaReviewMemberRole(role)) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Enter a valid email or Firebase UID and choose a workspace role other than Owner.' } });
  }

  let target: {
    uid: string;
    email?: string;
    emailVerified?: boolean;
    disabled?: boolean;
    displayName?: string;
    centralUid?: string;
    identitySource?: 'bakayise-central';
  };
  let foundProductAuthUser = false;
  const centralIdToken = String(req.body?.centralIdToken || '');
  try {
    target = identifier.kind === 'email'
      ? await getAuth().getUserByEmail(identifier.value)
      : await getAuth().getUser(identifier.value);
    foundProductAuthUser = true;
  } catch (error) {
    if ((error as { code?: string })?.code === 'auth/user-not-found') {
      try {
        target = await resolveCentralWorkspaceMember(identifier.value, centralIdToken, actor);
      } catch (resolutionError) {
        if (resolutionError instanceof WorkspaceMemberResolutionError) {
          return res.status(resolutionError.status).json({ error: { code: resolutionError.code, message: resolutionError.message } });
        }
        logger.error('Central-only workspace member resolution failed', { actorUid: actor.uid });
        return res.status(503).json({ error: { code: 'CENTRAL_LOOKUP_FAILED', message: 'Bakayise Central could not verify the selected account. Try again.' } });
      }
    } else {
      return res.status(503).json({ error: { code: 'AUTH_USER_LOOKUP_FAILED', message: 'Konnector could not verify the selected Firebase Authentication account. Try again.' } });
    }
  }
  if (foundProductAuthUser && !isEligibleExistingAuthUser(target)) {
    if (!centralIdToken) {
      return res.status(409).json({ error: { code: 'AUTH_USER_NOT_VERIFIED', message: 'The existing Konnector account must have a verified email and be enabled before workspace access can be granted.' } });
    }
    try {
      target = await resolveCentralWorkspaceMember(identifier.value, centralIdToken, actor);
      foundProductAuthUser = false;
    } catch (resolutionError) {
      if (resolutionError instanceof WorkspaceMemberResolutionError) {
        // A broker-created product session may have no email on its product
        // Auth record. If Central has no matching account, preserve the
        // original product-account verification explanation.
        if (resolutionError.code === 'CENTRAL_USER_NOT_FOUND') {
          return res.status(409).json({ error: { code: 'AUTH_USER_NOT_VERIFIED', message: 'The existing Konnector account must have a verified email and be enabled before workspace access can be granted.' } });
        }
        return res.status(resolutionError.status).json({ error: { code: resolutionError.code, message: resolutionError.message } });
      }
      logger.error('Central-only workspace member resolution failed', { actorUid: actor.uid });
      return res.status(503).json({ error: { code: 'CENTRAL_LOOKUP_FAILED', message: 'Bakayise Central could not verify the selected account. Try again.' } });
    }
  }
  if (!foundProductAuthUser && (!target.email || target.emailVerified !== true || target.disabled === true)) {
    return res.status(409).json({ error: { code: 'CENTRAL_USER_NOT_VERIFIED', message: 'The Bakayise Central account must be enabled and have a verified email before workspace access can be granted.' } });
  }

  const workspaceRef = db.doc(`workspaces/${CANONICAL_META_REVIEW_WORKSPACE_ID}`);
  const memberRef = workspaceRef.collection('members').doc(target.uid);
  const auditRef = workspaceRef.collection('audit_logs').doc(crypto.randomUUID());
  try {
    const result = await db.runTransaction(async (transaction) => {
      const [workspace, existingMember] = await Promise.all([transaction.get(workspaceRef), transaction.get(memberRef)]);
      if (!workspace.exists || !isCanonicalMetaReviewWorkspace(workspace.id, workspace.data() || {})) throw new Error('META_REVIEW_WORKSPACE_UNAVAILABLE');
      const existingData = existingMember.data() || {};
      if (workspace.get('ownerId') === target.uid || existingData.role === 'Owner') throw new Error('META_REVIEW_OWNER_PROTECTED');
      if (existingMember.exists && (existingData.uid !== target.uid || existingData.workspaceId !== workspace.id)) throw new Error('META_REVIEW_MEMBER_RECORD_CONFLICT');

      const previousRole = existingMember.exists ? existingData.role : undefined;
      const action = metaReviewMembershipAuditAction(previousRole, role);
      if (action === 'unchanged') return { action, member: { uid: target.uid, workspaceId: workspace.id, displayName: target.displayName || target.email, email: target.email, role } };

      const timestamp = FieldValue.serverTimestamp();
      const memberValue = {
        uid: target.uid,
        workspaceId: workspace.id,
        displayName: String(target.displayName || target.email || target.uid).slice(0, 120),
        email: target.email,
        role,
        updatedAt: timestamp,
      };
      if (existingMember.exists) transaction.update(memberRef, memberValue);
      else transaction.create(memberRef, { ...memberValue, createdAt: timestamp });
      transaction.create(auditRef, {
        id: auditRef.id,
        workspaceId: workspace.id,
        actorUid: actor.uid,
        actorName: String(actor.name || actor.email || 'Platform Administrator').slice(0, 120),
        action,
        resourceType: 'workspace_member',
        resourceId: target.uid,
        ...(target.centralUid ? { centralUid: target.centralUid, identitySource: 'bakayise-central' } : {}),
        summary: action === 'workspace.member.granted'
          ? `Granted ${role} workspace access to ${target.identitySource === 'bakayise-central' ? 'Central identity' : 'Firebase user'} ${target.uid}.`
          : `Changed workspace role for ${target.identitySource === 'bakayise-central' ? 'Central identity' : 'Firebase user'} ${target.uid} from ${String(previousRole)} to ${role}.`,
        createdAt: timestamp,
      });
      return { action, member: { uid: target.uid, workspaceId: workspace.id, displayName: memberValue.displayName, email: target.email || null, role } };
    });
    return res.json({ ...result, workspaceId: CANONICAL_META_REVIEW_WORKSPACE_ID, identitySource: target.identitySource || 'konnector-auth' });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'META_REVIEW_WORKSPACE_UNAVAILABLE') return res.status(404).json({ error: { code, message: 'The canonical Meta Review workspace is missing or inactive.' } });
    if (code === 'META_REVIEW_OWNER_PROTECTED') return res.status(409).json({ error: { code, message: 'The workspace owner cannot be changed through member access management.' } });
    if (code === 'META_REVIEW_MEMBER_RECORD_CONFLICT') return res.status(409).json({ error: { code, message: 'The existing membership record is inconsistent and was not changed.' } });
    logger.error('Meta Review workspace membership grant failed', { actorUid: actor.uid, targetUid: target.uid });
    return res.status(500).json({ error: { code: 'MEMBERSHIP_UPDATE_FAILED', message: 'Workspace access could not be updated. No other workspace data was changed.' } });
  }
});

app.post('/api/admin/meta-review/workspace-members/revoke', async (req, res) => {
  const actor = await requirePlatformAdmin(req, res);
  if (!actor) return;
  const identifier = parseMetaReviewMemberIdentifier(req.body?.uid);
  if (!identifier || identifier.kind !== 'uid') {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'A valid Firebase UID is required to revoke workspace access.' } });
  }

  const workspaceRef = db.doc(`workspaces/${CANONICAL_META_REVIEW_WORKSPACE_ID}`);
  const memberRef = workspaceRef.collection('members').doc(identifier.value);
  const auditRef = workspaceRef.collection('audit_logs').doc(crypto.randomUUID());
  try {
    await db.runTransaction(async (transaction) => {
      const [workspace, member] = await Promise.all([transaction.get(workspaceRef), transaction.get(memberRef)]);
      if (!workspace.exists || !isCanonicalMetaReviewWorkspace(workspace.id, workspace.data() || {})) throw new Error('META_REVIEW_WORKSPACE_UNAVAILABLE');
      if (!member.exists) throw new Error('META_REVIEW_MEMBER_NOT_FOUND');
      if (workspace.get('ownerId') === identifier.value || member.get('role') === 'Owner') throw new Error('META_REVIEW_OWNER_PROTECTED');
      if (member.get('uid') !== identifier.value || member.get('workspaceId') !== workspace.id) throw new Error('META_REVIEW_MEMBER_RECORD_CONFLICT');
      transaction.delete(memberRef);
      transaction.create(auditRef, {
        id: auditRef.id,
        workspaceId: workspace.id,
        actorUid: actor.uid,
        actorName: String(actor.name || actor.email || 'Platform Administrator').slice(0, 120),
        action: 'workspace.member.revoked',
        resourceType: 'workspace_member',
        resourceId: identifier.value,
        summary: `Revoked workspace access for Firebase user ${identifier.value}.`,
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    return res.json({ revoked: true, uid: identifier.value, workspaceId: CANONICAL_META_REVIEW_WORKSPACE_ID });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'META_REVIEW_WORKSPACE_UNAVAILABLE') return res.status(404).json({ error: { code, message: 'The canonical Meta Review workspace is missing or inactive.' } });
    if (code === 'META_REVIEW_MEMBER_NOT_FOUND') return res.status(404).json({ error: { code, message: 'That user is not a member of the canonical Meta Review workspace.' } });
    if (code === 'META_REVIEW_OWNER_PROTECTED') return res.status(409).json({ error: { code, message: 'The workspace owner cannot be revoked through member access management.' } });
    if (code === 'META_REVIEW_MEMBER_RECORD_CONFLICT') return res.status(409).json({ error: { code, message: 'The existing membership record is inconsistent and was not changed.' } });
    logger.error('Meta Review workspace membership revocation failed', { actorUid: actor.uid, targetUid: identifier.value });
    return res.status(500).json({ error: { code: 'MEMBERSHIP_UPDATE_FAILED', message: 'Workspace access could not be revoked. No other workspace data was changed.' } });
  }
});

async function verifyInternalMetaTestAsset(wabaId: string, phoneNumberId: string, accessToken: string, graphVersion: string) {
  let waba: { id?: string; name?: string };
  try {
    waba = await metaGraphRequest<{ id?: string; name?: string }>(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(wabaId)}?fields=id,name`, accessToken,
    );
  } catch (error) {
    if (error && typeof error === 'object') Object.assign(error, { metaStage: 'waba_lookup' });
    throw error;
  }
  const phoneNumbers = await discoverCustomerPhoneNumbers(graphVersion, wabaId, accessToken);
  let phoneDetails: ReturnType<typeof validateInternalMetaAssetMembership>;
  try {
    phoneDetails = validateInternalMetaAssetMembership(wabaId, phoneNumberId, waba.id, phoneNumbers);
  } catch (error) {
    if (error && typeof error === 'object') Object.assign(error, { metaStage: 'membership_check' });
    throw error;
  }
  const phone = phoneNumbers.find((item) => item.id === phoneNumberId)!;
  return {
    wabaName: typeof waba.name === 'string' ? waba.name : '',
    ...phoneDetails,
    verifiedPhoneName: typeof phone.verified_name === 'string' ? phone.verified_name : '',
  };
}

async function verifyInternalMetaPermissions(accessToken: string, graphVersion: string): Promise<string[]> {
  let permissionResult: { data?: unknown[] };
  try {
    permissionResult = await metaGraphRequest<{ data?: unknown[] }>(
      `https://graph.facebook.com/${graphVersion}/me/permissions`, accessToken,
    );
  } catch (error) {
    if (error && typeof error === 'object') Object.assign(error, { metaStage: 'permissions_check' });
    throw error;
  }
  const granted = extractGrantedPermissions(permissionResult);
  const required = ['whatsapp_business_management', 'whatsapp_business_messaging'];
  const missing = required.filter((permission) => !granted.includes(permission));
  if (missing.length) {
    throw Object.assign(new Error(`The Meta token is missing required permissions: ${missing.join(', ')}.`), {
      status: 403, metaCode: 'MISSING_WHATSAPP_PERMISSION', metaStage: 'permissions_check',
    });
  }
  return granted;
}

function formatMetaDiagnostic(safe: ReturnType<typeof sanitizeMetaError>): string {
  const identifiers = [safe.httpStatus ? `HTTP ${safe.httpStatus}` : '', safe.metaCode ? `Meta code ${safe.metaCode}` : '', safe.metaSubcode ? `subcode ${safe.metaSubcode}` : '']
    .filter(Boolean).join(' · ');
  return `${safe.category.replaceAll('_', ' ')}${identifiers ? ` (${identifiers})` : ''}: ${safe.message}`;
}

app.get('/api/admin/meta-test/diagnostics', async (req, res) => {
  const adminUser = await requirePlatformAdmin(req, res);
  if (!adminUser) return;
  const resources = await loadInternalMetaTestResources();
  const workspaceMembership = resources
    ? await ensureInternalReviewWorkspaceMembership(adminUser, resources.workspaceId)
    : null;
  const privateData = resources?.credentialsSnapshot.data() || {};
  const config = resources?.config || {};
  const integrationData = resources?.integrationSnapshot.data() || {};
  const workspaceSnapshot = resources ? await db.doc(`workspaces/${resources.workspaceId}`).get() : null;
  const verifiedBinding = resources && workspaceSnapshot?.exists
    ? resolveVerifiedInternalMetaBinding(config, { id: workspaceSnapshot.id, ...workspaceSnapshot.data() }, integrationData, privateData)
    : { connected: false as const, reason: 'configuration_missing' as const };
  let workspaceMetaTemplateCount: number | null = null;
  if (resources && typeof config.wabaId === 'string') {
    const workspaceTemplates = await db.collection(internalMetaTestDocumentPaths(resources.workspaceId, resources.integrationId).templates).where('source', '==', 'meta').get();
    workspaceMetaTemplateCount = workspaceTemplates.docs.filter((template) => template.get('wabaId') === config.wabaId).length;
  }
  const platformTestToken = await getRuntimeSecret('META_SYSTEM_USER_TOKEN');
  const recipients = Array.isArray(privateData.allowedTestRecipients)
    ? privateData.allowedTestRecipients.filter((item): item is string => typeof item === 'string')
    : [];
  const wabaId = process.env.META_WABA_ID || (typeof config.wabaId === 'string' ? config.wabaId : '');
  const phoneNumberId = process.env.META_PHONE_NUMBER_ID || (typeof config.phoneNumberId === 'string' ? config.phoneNumberId : '');
  const graphApiVersion = String(config.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');
  const savedAssetMatchesConfigured = (!process.env.META_WABA_ID || config.wabaId === process.env.META_WABA_ID) &&
    (!process.env.META_PHONE_NUMBER_ID || config.phoneNumberId === process.env.META_PHONE_NUMBER_ID);
  let verifiedAsset: Awaited<ReturnType<typeof verifyInternalMetaTestAsset>> | null = null;
  let assetValidationError: ReturnType<typeof sanitizeMetaError> | null = null;
  let permissionValidationStatus = platformTestToken ? 'unverified' : 'credential_unavailable';
  let liveGrantedPermissions: string[] = [];
  let assetValidationStatus = wabaId && phoneNumberId ? (platformTestToken ? 'unverified' : 'credential_unavailable') : 'not_configured';
  if (wabaId && phoneNumberId && platformTestToken) {
    try {
      liveGrantedPermissions = await verifyInternalMetaPermissions(platformTestToken, graphApiVersion);
      permissionValidationStatus = 'verified';
      verifiedAsset = await verifyInternalMetaTestAsset(wabaId, phoneNumberId, platformTestToken, graphApiVersion);
      assetValidationStatus = 'verified';
    } catch (error) {
      assetValidationError = sanitizeMetaError(error, [platformTestToken]);
      assetValidationStatus = assetValidationError.category;
      if (assetValidationError.stage === 'permissions_check') permissionValidationStatus = assetValidationError.category;
    }
  }
  return res.json({
    configured: Boolean(resources?.integrationSnapshot.exists && privateData.internalTestAccount === true),
    canonicalWorkspaceId: resources?.workspaceId || null,
    integrationDocumentPath: resources ? internalMetaTestDocumentPaths(resources.workspaceId, resources.integrationId).integration : null,
    privateCredentialDocumentPath: resources ? internalMetaTestDocumentPaths(resources.workspaceId, resources.integrationId).privateCredentials : null,
    templateCollectionPath: resources ? internalMetaTestDocumentPaths(resources.workspaceId, resources.integrationId).templates : null,
    integrationWorkspaceId: typeof integrationData.workspaceId === 'string' ? integrationData.workspaceId : null,
    integrationStatus: typeof integrationData.status === 'string' ? integrationData.status : 'missing',
    integrationHealthStatus: typeof integrationData.healthStatus === 'string' ? integrationData.healthStatus : 'unknown',
    integrationWabaId: typeof integrationData.wabaId === 'string' ? integrationData.wabaId : null,
    integrationPhoneNumberId: typeof integrationData.phoneNumberId === 'string' ? integrationData.phoneNumberId : null,
    integrationAssetValidationStatus: typeof integrationData.assetValidationStatus === 'string' ? integrationData.assetValidationStatus : 'missing',
    integrationBindingStatus: verifiedBinding.connected ? 'verified' : verifiedBinding.reason,
    internalIntegrationPathsMatchConfig: verifiedBinding.connected,
    credentialConfigured: resources ? privateData.usesPlatformTestCredential === true && Boolean(platformTestToken) : Boolean(platformTestToken),
    credentialSource: privateData.usesPlatformTestCredential === true || (!resources && platformTestToken) ? 'Firebase Secret Manager platform system-user token' : null,
    appIdConfigured: /^\d{5,32}$/.test(META_APP_ID),
    graphApiVersion,
    permissionValidationStatus,
    liveGrantedPermissions,
    onboardingEnabled: false,
    workspaceId: resources?.workspaceId || null,
    workspaceName: workspaceMembership?.name || null,
    workspaceRole: workspaceMembership?.role || null,
    workspaceMembershipStatus: workspaceMembership ? 'ready' : resources ? 'missing' : 'not_configured',
    integrationId: resources?.integrationId || null,
    wabaId: wabaId || null,
    wabaName: verifiedAsset?.wabaName || (savedAssetMatchesConfigured ? config.wabaName : null) || null,
    phoneNumberId: phoneNumberId || null,
    verifiedPhoneNumber: verifiedAsset?.verifiedPhoneNumber || (savedAssetMatchesConfigured ? config.verifiedPhoneNumber : null) || null,
    testPhoneNumber: verifiedAsset?.verifiedPhoneNumber || process.env.META_TEST_PHONE_NUMBER || (savedAssetMatchesConfigured ? config.testPhoneNumber : null) || null,
    verifiedPhoneName: verifiedAsset?.verifiedPhoneName || null,
    assetValidationStatus,
    assetValidationError,
    authorizedRecipients: recipients.map(maskE164),
    authorizedRecipientsForForm: recipients,
    connectionStatus: verifiedBinding.connected ? 'verified' : (typeof config.connectionStatus === 'string' ? config.connectionStatus : 'unconfigured'),
    grantedPermissions: Array.isArray(config.grantedPermissions) ? config.grantedPermissions : [],
    wabaSubscriptionStatus: config.wabaSubscriptionStatus || 'unknown',
    lastConnectionCheckAt: config.lastConnectionCheckAt || null,
    lastIncomingWebhookAt: config.lastIncomingWebhookAt || null,
    lastIncomingWebhookEvent: config.lastIncomingWebhookEvent || null,
    lastSuccessfulOutgoingMessageAt: config.lastSuccessfulOutgoingMessageAt || null,
    lastOutgoingMessageStatus: config.lastOutgoingMessageStatus || null,
    templateSyncStatus: config.templateSyncStatus || 'not_synced',
    templateSyncAt: config.templateSyncAt || null,
    templateCount: Number(config.templateCount || 0),
    workspaceMetaTemplateCount,
    recentMetaErrors: Array.isArray(config.recentMetaErrors) ? config.recentMetaErrors : [],
  });
});

app.post('/api/admin/meta-test/config', async (req, res) => {
  const user = await requirePlatformAdmin(req, res);
  if (!user) return;
  if (req.body && typeof req.body === 'object' && 'accessToken' in req.body) {
    return res.status(400).json({ error: { code: 'TOKEN_INPUT_NOT_ACCEPTED', message: 'Meta access tokens are managed server-side in Firebase Secret Manager and are not accepted through browser forms.' } });
  }
  let input;
  try { input = validateInternalMetaTestInput(req.body); }
  catch (error) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: error instanceof Error ? error.message : 'Invalid internal test configuration.' } });
  }
  const configuredWabaId = process.env.META_WABA_ID?.trim();
  const configuredPhoneNumberId = process.env.META_PHONE_NUMBER_ID?.trim();
  if (configuredWabaId && input.wabaId !== configuredWabaId) {
    return res.status(409).json({ error: { code: 'TEST_WABA_ID_MISMATCH', message: 'Use the WABA configured for this internal test account.' } });
  }
  if (configuredPhoneNumberId && input.phoneNumberId !== configuredPhoneNumberId) {
    return res.status(409).json({ error: { code: 'TEST_PHONE_ID_MISMATCH', message: 'Use the phone number configured for this internal test account.' } });
  }
  const accessToken = await getRuntimeSecret('META_SYSTEM_USER_TOKEN');
  if (!accessToken) {
    return res.status(503).json({ error: { code: 'TEST_CREDENTIAL_UNAVAILABLE', message: 'The existing platform test credential is not available in Firebase Secret Manager.' } });
  }
  const graphApiVersion = input.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0';
  let verifiedAsset: Awaited<ReturnType<typeof verifyInternalMetaTestAsset>>;
  try {
    await verifyInternalMetaPermissions(accessToken, graphApiVersion);
    verifiedAsset = await verifyInternalMetaTestAsset(input.wabaId, input.phoneNumberId, accessToken, graphApiVersion);
  } catch (error) {
    const safe = sanitizeMetaError(error, [accessToken]);
    logger.warn('Internal Meta test asset validation failed', { category: safe.category, stage: safe.stage, httpStatus: safe.httpStatus, metaCode: safe.metaCode, metaSubcode: safe.metaSubcode });
    return res.status(422).json({ error: { code: 'TEST_ASSET_VALIDATION_FAILED', message: `Meta test configuration validation failed. ${formatMetaDiagnostic(safe)}`, diagnostic: safe } });
  }
  if (normalizeE164(input.testPhoneNumber) !== verifiedAsset.verifiedPhoneNumber) {
    return res.status(422).json({ error: { code: 'TEST_SENDER_NUMBER_MISMATCH', message: 'The sender number must match the verified number returned for this Meta phone number ID.' } });
  }
  const suffix = crypto.createHash('sha256').update(user.uid).digest('hex').slice(0, 24);
  const workspaceId = `review_${suffix}`;
  let workspace;
  try { workspace = await ensureInternalReviewWorkspace(user); }
  catch { return res.status(409).json({ error: { code: 'REVIEW_WORKSPACE_CONFLICT', message: 'The internal review workspace could not be prepared safely.' } }); }
  const paths = internalMetaTestDocumentPaths(workspace.id, INTERNAL_META_TEST_INTEGRATION_ID);
  const configRef = db.doc(paths.config);
  const currentConfig = await configRef.get();
  if (currentConfig.exists && currentConfig.get('workspaceId') !== workspaceId) {
    return res.status(409).json({ error: { code: 'INTERNAL_TEST_OWNER_MISMATCH', message: 'This internal Meta test account is already assigned to its existing review workspace.' } });
  }
  const integrationId = INTERNAL_META_TEST_INTEGRATION_ID;
  const integrationRef = db.doc(paths.integration);
  const privateRef = db.doc(paths.privateCredentials);
  const existingPrivate = await privateRef.get();
  const timestamp = FieldValue.serverTimestamp();
  const batch = db.batch();
  batch.set(integrationRef, {
    id: integrationId,
    workspaceId: workspace.id,
    provider: 'whatsapp',
    label: 'Konnector Internal WhatsApp Test',
    onboardingMethod: 'manual',
    mode: 'test',
    status: 'pending_authorization',
    wabaId: input.wabaId,
    phoneNumberId: input.phoneNumberId,
    displayPhoneNumber: input.testPhoneNumber,
    metaAppId: META_APP_ID,
    graphApiVersion,
    hasStoredCredentials: true,
    healthStatus: 'unconfigured',
    internalTestAccount: true,
    assetValidationStatus: 'verified',
    assetValidatedAt: timestamp,
    createdBy: user.uid,
    createdAt: existingPrivate.exists ? (await integrationRef.get()).get('createdAt') || timestamp : timestamp,
    updatedAt: timestamp,
  }, { merge: true });
  batch.set(privateRef, {
    provider: 'whatsapp',
    internalTestAccount: true,
    usesPlatformTestCredential: true,
    wabaId: input.wabaId,
    phoneNumberId: input.phoneNumberId,
    testPhoneNumber: input.testPhoneNumber,
    allowedTestRecipients: input.allowedRecipients,
    credentialSecretName: 'META_SYSTEM_USER_TOKEN',
    updatedAt: timestamp,
  }, { merge: true });
  batch.set(configRef, {
    workspaceId: workspace.id,
    integrationId,
    wabaId: input.wabaId,
    phoneNumberId: input.phoneNumberId,
    testPhoneNumber: input.testPhoneNumber,
    wabaName: verifiedAsset.wabaName,
    verifiedPhoneNumber: verifiedAsset.verifiedPhoneNumber,
    graphApiVersion,
    connectionStatus: 'not_tested',
    wabaSubscriptionStatus: 'unknown',
    configuredByUid: user.uid,
    configuredAt: timestamp,
    updatedAt: timestamp,
  }, { merge: true });
  await batch.commit();
  return res.json({ configured: true, credentialConfigured: true, credentialSource: 'Firebase Secret Manager', workspaceId: workspace.id, integrationId, authorizedRecipientCount: input.allowedRecipients.length, assetValidationStatus: 'verified' });
});

app.post('/api/admin/meta-test/connection', async (req, res) => {
  if (!await requirePlatformAdmin(req, res)) return;
  const resources = await loadInternalMetaTestResources();
  const privateData = resources?.credentialsSnapshot.data() || {};
  if (!resources || !resources.integrationSnapshot.exists || privateData.internalTestAccount !== true || privateData.usesPlatformTestCredential !== true) {
    return res.status(409).json({ error: { code: 'TEST_ACCOUNT_NOT_CONFIGURED', message: 'Configure the internal Meta test account first.' } });
  }
  const accessToken = await getInternalMetaTokenForValidation(resources);
  if (!accessToken) return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'The platform test credential cannot be accessed.' } });
  const config = resources.config;
  const integration = resources.integrationSnapshot.data() || {};
  const credentials = resources.credentialsSnapshot.data() || {};
  if (!internalMetaConfigMatchesDocuments(config, integration, credentials)) {
    return res.status(409).json({ error: { code: 'INTERNAL_TEST_BINDING_MISMATCH', message: 'The configured WABA, phone number, workspace integration, and server-side test credential do not match.' } });
  }
  const graphVersion = String(config.graphApiVersion || integration.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');
  try {
    const grantedPermissions = await verifyInternalMetaPermissions(accessToken, graphVersion);
    const verifiedAsset = await verifyInternalMetaTestAsset(String(config.wabaId), String(config.phoneNumberId), accessToken, graphVersion);
    if (verifiedAsset.verifiedPhoneNumber !== config.testPhoneNumber) {
      throw Object.assign(new Error('Phone number display mismatch'), { status: 400, metaCode: 'TEST_PHONE_NUMBER_MISMATCH' });
    }

    const permissionsStatus = 'verified';

    let wabaSubscriptionStatus = 'not_confirmed';
    const appId = META_APP_ID;
    try {
      const subscriptionUrl = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(String(config.wabaId))}/subscribed_apps`;
      const subscribedBefore = await metaGraphRequest<{ data?: unknown[] }>(subscriptionUrl, accessToken);
      const isSubscribed = (result: { data?: unknown[] }) => (result.data || []).some((entry) => {
        if (!entry || typeof entry !== 'object') return false;
        const item = entry as Record<string, unknown>;
        const apiData = item.whatsapp_business_api_data && typeof item.whatsapp_business_api_data === 'object'
          ? item.whatsapp_business_api_data as Record<string, unknown> : {};
        return item.id === appId || apiData.id === appId;
      });
      if (isSubscribed(subscribedBefore)) wabaSubscriptionStatus = 'subscribed';
      else {
        await metaGraphRequest(subscriptionUrl, accessToken, { method: 'POST' });
        const subscribedAfter = await metaGraphRequest<{ data?: unknown[] }>(subscriptionUrl, accessToken);
        wabaSubscriptionStatus = isSubscribed(subscribedAfter) ? 'subscribed' : 'not_confirmed';
      }
    } catch (error) {
      wabaSubscriptionStatus = 'failed';
      await recordInternalMetaError('webhook_subscription_check', error, [accessToken]);
    }

    const updatedAt = FieldValue.serverTimestamp();
    await Promise.all([
      resources.configRef.set({
        connectionStatus: 'verified', permissionsStatus, grantedPermissions, wabaSubscriptionStatus,
        wabaName: verifiedAsset.wabaName,
        verifiedPhoneNumber: verifiedAsset.verifiedPhoneNumber,
        lastConnectionCheckAt: new Date().toISOString(), updatedAt,
      }, { merge: true }),
      resources.integrationSnapshot.ref.update({
        status: 'connected', healthStatus: 'healthy', displayPhoneNumber: verifiedAsset.verifiedPhoneNumber,
        internalTestAccount: true, assetValidationStatus: 'verified', assetValidatedAt: updatedAt,
        updatedAt,
      }),
    ]);
    return res.json({
      connected: true,
      wabaId: config.wabaId,
      wabaName: verifiedAsset.wabaName || null,
      phoneNumberId: config.phoneNumberId,
      displayPhoneNumber: verifiedAsset.verifiedPhoneNumber,
      permissionsStatus,
      grantedPermissions,
      wabaSubscriptionStatus,
    });
  } catch (error) {
    const safe = await recordInternalMetaError('connection_test', error, [accessToken]);
    await resources.configRef.set({ connectionStatus: 'failed', lastConnectionCheckAt: new Date().toISOString(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await resources.integrationSnapshot.ref.update({ status: 'action_required', healthStatus: 'degraded', assetValidationStatus: 'failed', assetValidatedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }).catch(() => undefined);
    return res.status(502).json({ error: { code: 'META_CONNECTION_FAILED', message: `Meta connection check failed. ${formatMetaDiagnostic(safe)}`, diagnostic: safe } });
  }
});

app.post('/api/admin/meta-test/templates/sync', async (req, res) => {
  const user = await requirePlatformAdmin(req, res);
  if (!user) return;
  const resources = await loadInternalMetaTestResources();
  const privateData = resources?.credentialsSnapshot.data() || {};
  if (!resources || !resources.integrationSnapshot.exists || privateData.internalTestAccount !== true || privateData.usesPlatformTestCredential !== true) {
    return res.status(409).json({ error: { code: 'TEST_ACCOUNT_NOT_CONFIGURED', message: 'Configure and verify the internal Meta test account first.' } });
  }
  const workspaceSnapshot = await db.doc(`workspaces/${resources.workspaceId}`).get();
  const binding = workspaceSnapshot.exists
    ? resolveVerifiedInternalMetaBinding(resources.config, { id: workspaceSnapshot.id, ...workspaceSnapshot.data() }, resources.integrationSnapshot.data() || {}, privateData)
    : { connected: false as const, reason: 'workspace_mismatch' as const };
  if (!binding.connected) {
    return res.status(409).json({ error: { code: 'INTERNAL_TEST_BINDING_NOT_VERIFIED', message: 'Template synchronization requires the verified integration in its canonical review workspace.' } });
  }
  const accessToken = await getIntegrationToken(resources.workspaceId, resources.integrationId, resources.integrationSnapshot.data() || {});
  if (!accessToken) return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'The platform test credential cannot be accessed.' } });
  const version = String(resources.config.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');
  try {
    let next: string | null = `https://graph.facebook.com/${version}/${encodeURIComponent(String(resources.config.wabaId))}/message_templates?fields=id,name,status,category,language,components,rejected_reason,quality_score&limit=100`;
    const providerTemplates: MetaTemplate[] = [];
    for (let page = 0; next && page < 10; page += 1) {
      const result: { data?: MetaTemplate[]; paging?: { next?: string } } = await metaGraphRequest(next, accessToken);
      providerTemplates.push(...(Array.isArray(result.data) ? result.data : []));
      next = typeof result.paging?.next === 'string' && result.paging.next.startsWith('https://graph.facebook.com/') ? result.paging.next : null;
      if (page === 9 && next) throw Object.assign(new Error('Template pagination incomplete'), { status: 502, metaCode: 'TEMPLATE_PAGE_LIMIT' });
    }
    const templateCollectionPath = internalMetaTestDocumentPaths(resources.workspaceId, resources.integrationId).templates;
    const existingSnapshot = await db.collection(templateCollectionPath).get();
    const existingRecords = templateRecordsFromSnapshot(existingSnapshot);
    const existingById = new Map(existingSnapshot.docs.map((document) => [document.id, document]));
    const allowUnscopedDraft = await workspaceHasOnlyWaba(resources.workspaceId, String(resources.config.wabaId));
    for (const item of providerTemplates) {
      await reconcileProviderTemplate(resources.workspaceId, String(resources.config.wabaId), String(resources.config.configuredByUid || user.uid), item, existingRecords, existingById, allowUnscopedDraft);
    }
    await resources.configRef.set({
      templateSyncStatus: 'succeeded', templateSyncAt: new Date().toISOString(), templateCount: providerTemplates.length,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return res.json({ source: 'meta', synchronized: true, count: providerTemplates.length });
  } catch (error) {
    await recordInternalMetaError('template_sync', error);
    await resources.configRef.set({ templateSyncStatus: 'failed', templateSyncAt: new Date().toISOString(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return res.status(502).json({ error: { code: 'META_TEMPLATE_SYNC_FAILED', message: 'Meta templates could not be synchronized. Check the connection and WhatsApp Business Management permission.' } });
  }
});

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

async function requireWorkspaceDeveloper(req: Request, res: Response, workspaceId: string, allowedRoles = ['Owner', 'Administrator', 'Developer']) {
  const bearer = req.header('authorization') || '';
  if (!bearer.startsWith('Bearer ')) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
    return null;
  }
  let user;
  try { user = await getAuth().verifyIdToken(bearer.slice(7).trim(), true); }
  catch {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
    return null;
  }
  if (user.email_verified !== true) {
    res.status(403).json({ error: { code: 'EMAIL_NOT_VERIFIED', message: 'A verified account is required.' } });
    return null;
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId)) {
    res.status(400).json({ error: { code: 'INVALID_WORKSPACE', message: 'Workspace ID is invalid.' } });
    return null;
  }
  const [workspace, member] = await Promise.all([
    db.doc(`workspaces/${workspaceId}`).get(),
    db.doc(`workspaces/${workspaceId}/members/${user.uid}`).get(),
  ]);
  if (!workspace.exists || workspace.data()?.deletionStatus === 'deletion_requested') {
    res.status(404).json({ error: { code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' } });
    return null;
  }
  if (!allowedRoles.includes(String(member.data()?.role || ''))) {
    res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Workspace developer access is required.' } });
    return null;
  }
  return {
    uid: user.uid,
    email: typeof user.email === 'string' ? user.email : '',
    billingEmail: resolveVerifiedBillingEmail(user),
    workspace: workspace.data() || {},
  };
}

/**
 * Broker-created product Auth users intentionally have no email on their
 * Firebase Auth record. Their verified Central email is retained in
 * server-issued custom claims instead. Use that identity for payment provider
 * customer records, while rejecting stale/mismatched product and Central
 * addresses.
 */
function resolveVerifiedBillingEmail(user: DecodedIdToken): string | null {
  if (user.email_verified !== true) return null;
  const claims = user as DecodedIdToken & {
    bakayiseUid?: unknown;
    bakayiseEmail?: unknown;
    bakayiseEmailVerified?: unknown;
  };
  const productEmail = typeof user.email === 'string' ? user.email.trim() : '';
  const centralEmail = typeof claims.bakayiseEmail === 'string' ? claims.bakayiseEmail.trim() : '';
  const centralUid = typeof claims.bakayiseUid === 'string' ? claims.bakayiseUid.trim() : '';
  const hasCentralIdentity = Boolean(centralUid || centralEmail || claims.bakayiseEmailVerified === true);

  if (hasCentralIdentity) {
    if (claims.bakayiseEmailVerified !== true || !centralUid || !isValidBillingEmail(centralEmail)) return null;
    if (productEmail && productEmail.toLowerCase() !== centralEmail.toLowerCase()) return null;
    return centralEmail;
  }

  return isValidBillingEmail(productEmail) ? productEmail : null;
}

function isValidBillingEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

const API_KEY_ALLOWED_SCOPES = new Set(['messages:write']);

function makeApiKey(environment: 'test' | 'production') {
  const raw = `kn_${environment === 'test' ? 'test' : 'live'}_${crypto.randomBytes(32).toString('base64url')}`;
  return { raw, prefix: raw.slice(0, 16), hash: hashApiKey(raw) };
}

app.post('/api/api-keys', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : '';
  const access = await requireWorkspaceDeveloper(req, res, workspaceId);
  if (!access) return;
  const keyId = typeof body.keyId === 'string' ? body.keyId : `key_${crypto.randomUUID().replace(/-/g, '')}`;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const environment = body.environment === 'production' ? 'production' : body.environment === 'test' ? 'test' : '';
  const scopes = Array.isArray(body.scopes) ? body.scopes : [];
  const expiresAt = typeof body.expiresAt === 'string' ? body.expiresAt : undefined;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(keyId) || name.length < 2 || name.length > 80 || !environment ||
      scopes.length < 1 || scopes.length > API_KEY_ALLOWED_SCOPES.size ||
      scopes.some((scope) => typeof scope !== 'string' || !API_KEY_ALLOWED_SCOPES.has(scope)) ||
      (expiresAt !== undefined && (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()))) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'API key details are invalid.' } });
  }
  const key = makeApiKey(environment);
  const masterKey = await getRuntimeSecret('KONNECTOR_MASTER_KEY');
  const encryptedKey = masterKey ? encryptCustomerToken(key.raw, masterKey) : null;
  const keyRef = db.doc(`workspaces/${workspaceId}/api_keys/${keyId}`);
  const credentialRef = db.doc(`workspaces/${workspaceId}/private_api_keys/${keyId}`);
  const auditRef = db.doc(`workspaces/${workspaceId}/audit_logs/${crypto.randomUUID().replace(/-/g, '')}`);
  try {
    await db.runTransaction(async (transaction) => {
      const [existingPublic, existingPrivate] = await Promise.all([transaction.get(keyRef), transaction.get(credentialRef)]);
      if (existingPublic.exists || existingPrivate.exists) throw Object.assign(new Error('API key ID exists'), { code: 'ALREADY_EXISTS' });
      const timestamp = FieldValue.serverTimestamp();
      transaction.create(keyRef, {
        id: keyId, workspaceId, name, environment, keyPrefix: key.prefix,
        scopes, status: 'active', ...(expiresAt ? { expiresAt } : {}), createdBy: access.uid,
        createdAt: timestamp, updatedAt: timestamp,
      });
      transaction.create(credentialRef, {
        id: keyId, keyId, workspaceId, name, keyHash: key.hash, scopes, status: 'active',
        ...(encryptedKey ? { keyEncrypted: encryptedKey } : {}),
        ...(expiresAt ? { expiresAt } : {}), createdAt: timestamp, updatedAt: timestamp,
      });
      transaction.create(auditRef, {
        id: auditRef.id, workspaceId, actorUid: access.uid, actorName: `Workspace user ${access.uid}`,
        action: 'api_key.created', resourceType: 'api_key', resourceId: keyId,
        summary: `Created ${environment} API key "${name}"`, createdAt: timestamp,
      });
    });
  } catch (error) {
    if ((error as { code?: number | string })?.code === 6 || String((error as { code?: number | string })?.code) === 'ALREADY_EXISTS' || String(error).includes('ALREADY_EXISTS')) {
      return res.status(409).json({ error: { code: 'API_KEY_ID_EXISTS', message: 'That API key identifier is already in use.' } });
    }
    throw error;
  }
  res.set('Cache-Control', 'no-store');
  return res.status(201).json({ id: keyId, keyPrefix: key.prefix, fullKey: key.raw, keyRecoverable: Boolean(encryptedKey) });
});

app.post('/api/api-keys/:keyId/rotate', async (req, res) => {
  const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : '';
  const access = await requireWorkspaceDeveloper(req, res, workspaceId);
  if (!access) return;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(req.params.keyId)) return res.status(400).json({ error: { code: 'INVALID_API_KEY_ID', message: 'API key ID is invalid.' } });
  const keyRef = db.doc(`workspaces/${workspaceId}/api_keys/${req.params.keyId}`);
  const credentialRef = db.doc(`workspaces/${workspaceId}/private_api_keys/${req.params.keyId}`);
  const [current, credential] = await Promise.all([keyRef.get(), credentialRef.get()]);
  if (!current.exists || current.get('workspaceId') !== workspaceId || (credential.exists && credential.get('workspaceId') !== workspaceId)) return res.status(404).json({ error: { code: 'API_KEY_NOT_FOUND', message: 'API key not found.' } });
  const environment = current.get('environment') === 'production' ? 'production' : 'test';
  const key = makeApiKey(environment);
  const masterKey = await getRuntimeSecret('KONNECTOR_MASTER_KEY');
  const timestamp = FieldValue.serverTimestamp();
  const auditRef = db.doc(`workspaces/${workspaceId}/audit_logs/${crypto.randomUUID().replace(/-/g, '')}`);
  await db.runTransaction(async (transaction) => {
    const [currentInTransaction, credentialInTransaction] = await Promise.all([transaction.get(keyRef), transaction.get(credentialRef)]);
    if (!currentInTransaction.exists || currentInTransaction.get('workspaceId') !== workspaceId) throw new Error('API_KEY_NOT_FOUND');
    transaction.update(keyRef, { keyPrefix: key.prefix, status: 'active', updatedAt: timestamp });
    transaction.set(credentialRef, {
      id: req.params.keyId, keyId: req.params.keyId, workspaceId, name: String(currentInTransaction.get('name') || 'API key'),
      keyHash: key.hash, scopes: currentInTransaction.get('scopes') || [], status: 'active',
      ...(masterKey ? { keyEncrypted: encryptCustomerToken(key.raw, masterKey) } : {}),
      ...(typeof currentInTransaction.get('expiresAt') === 'string' ? { expiresAt: currentInTransaction.get('expiresAt') } : {}),
      createdAt: credentialInTransaction.get('createdAt') || timestamp, updatedAt: timestamp,
    });
    transaction.create(auditRef, {
      id: auditRef.id, workspaceId, actorUid: access.uid, actorName: `Workspace user ${access.uid}`,
      action: 'api_key.rotated', resourceType: 'api_key', resourceId: req.params.keyId,
      summary: `Rotated API key "${String(currentInTransaction.get('name') || 'API key').slice(0, 80)}"`, createdAt: timestamp,
    });
  });
  res.set('Cache-Control', 'no-store');
  return res.json({ id: req.params.keyId, keyPrefix: key.prefix, fullKey: key.raw, keyRecoverable: Boolean(masterKey) });
});

app.post('/api/api-keys/:keyId/reveal', async (req, res) => {
  const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : '';
  const access = await requireWorkspaceDeveloper(req, res, workspaceId);
  if (!access) return;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(req.params.keyId)) return res.status(400).json({ error: { code: 'INVALID_API_KEY_ID', message: 'API key ID is invalid.' } });

  const keyRef = db.doc(`workspaces/${workspaceId}/api_keys/${req.params.keyId}`);
  const credentialRef = db.doc(`workspaces/${workspaceId}/private_api_keys/${req.params.keyId}`);
  const [keySnapshot, credentialSnapshot] = await Promise.all([keyRef.get(), credentialRef.get()]);
  if (!keySnapshot.exists || !credentialSnapshot.exists || keySnapshot.get('workspaceId') !== workspaceId || credentialSnapshot.get('workspaceId') !== workspaceId) {
    return res.status(404).json({ error: { code: 'API_KEY_NOT_FOUND', message: 'API key not found.' } });
  }
  if (keySnapshot.get('status') !== 'active' || credentialSnapshot.get('status') !== 'active') {
    return res.status(409).json({ error: { code: 'API_KEY_NOT_ACTIVE', message: 'Only an active API key can be copied.' } });
  }
  const expiresAt = keySnapshot.get('expiresAt');
  if (typeof expiresAt === 'string' && Number.isFinite(Date.parse(expiresAt)) && Date.parse(expiresAt) <= Date.now()) {
    return res.status(409).json({ error: { code: 'API_KEY_EXPIRED', message: 'This API key has expired and cannot be copied.' } });
  }
  const encryptedKey = credentialSnapshot.get('keyEncrypted');
  if (typeof encryptedKey !== 'string' || !encryptedKey) {
    return res.status(409).json({ error: { code: 'API_KEY_NOT_RECOVERABLE', message: 'This key was created before secure key retrieval was enabled. Rotate it once to create a copyable replacement.' } });
  }
  const masterKey = await getRuntimeSecret('KONNECTOR_MASTER_KEY');
  if (!masterKey) return res.status(503).json({ error: { code: 'API_KEY_ENCRYPTION_UNAVAILABLE', message: 'Secure API key retrieval is temporarily unavailable.' } });

  let fullKey = '';
  try { fullKey = decryptCustomerToken(encryptedKey, masterKey); }
  catch { return res.status(503).json({ error: { code: 'API_KEY_SECRET_UNAVAILABLE', message: 'This API key could not be securely retrieved.' } }); }
  const expectedHash = String(credentialSnapshot.get('keyHash') || '');
  const actualHash = hashApiKey(fullKey);
  const actualDigest = Buffer.from(actualHash, 'hex');
  const expectedDigest = /^[a-f0-9]{64}$/i.test(expectedHash) ? Buffer.from(expectedHash, 'hex') : Buffer.alloc(0);
  if (!fullKey.startsWith(String(keySnapshot.get('keyPrefix') || '')) || actualDigest.length !== expectedDigest.length || !crypto.timingSafeEqual(actualDigest, expectedDigest)) {
    return res.status(503).json({ error: { code: 'API_KEY_SECRET_INVALID', message: 'This API key could not be securely retrieved.' } });
  }

  await db.collection(`workspaces/${workspaceId}/audit_logs`).add({
    id: crypto.randomUUID().replace(/-/g, ''), workspaceId, actorUid: access.uid,
    actorName: `Workspace user ${access.uid}`, action: 'api_key.revealed', resourceType: 'api_key',
    resourceId: req.params.keyId, summary: `Retrieved API key "${String(keySnapshot.get('name') || 'API key').slice(0, 80)}"`,
    createdAt: FieldValue.serverTimestamp(),
  });
  res.set('Cache-Control', 'no-store, max-age=0');
  res.set('Pragma', 'no-cache');
  return res.json({ id: req.params.keyId, keyPrefix: String(keySnapshot.get('keyPrefix') || ''), fullKey });
});

app.delete('/api/api-keys/:keyId', async (req, res) => {
  const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : '';
  const access = await requireWorkspaceDeveloper(req, res, workspaceId);
  if (!access) return;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(req.params.keyId)) return res.status(400).json({ error: { code: 'INVALID_API_KEY_ID', message: 'API key ID is invalid.' } });
  const keyRef = db.doc(`workspaces/${workspaceId}/api_keys/${req.params.keyId}`);
  const credentialRef = db.doc(`workspaces/${workspaceId}/private_api_keys/${req.params.keyId}`);
  const [current, credential] = await Promise.all([keyRef.get(), credentialRef.get()]);
  if (!current.exists || current.get('workspaceId') !== workspaceId || (credential.exists && credential.get('workspaceId') !== workspaceId)) return res.status(404).json({ error: { code: 'API_KEY_NOT_FOUND', message: 'API key not found.' } });
  const auditRef = db.doc(`workspaces/${workspaceId}/audit_logs/${crypto.randomUUID().replace(/-/g, '')}`);
  await db.runTransaction(async (transaction) => {
    const [currentInTransaction, credentialInTransaction] = await Promise.all([transaction.get(keyRef), transaction.get(credentialRef)]);
    if (!currentInTransaction.exists || currentInTransaction.get('workspaceId') !== workspaceId) throw new Error('API_KEY_NOT_FOUND');
    transaction.update(keyRef, { status: 'revoked', updatedAt: FieldValue.serverTimestamp() });
    if (credentialInTransaction.exists) transaction.delete(credentialRef);
    transaction.create(auditRef, {
      id: auditRef.id, workspaceId, actorUid: access.uid, actorName: `Workspace user ${access.uid}`,
      action: 'api_key.revoked', resourceType: 'api_key', resourceId: req.params.keyId,
      summary: `Revoked API key "${String(currentInTransaction.get('name') || 'API key').slice(0, 80)}"`, createdAt: FieldValue.serverTimestamp(),
    });
  });
  return res.json({ id: req.params.keyId, status: 'revoked' });
});

function monthKeyInSouthAfrica(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit' }).formatToParts(date);
  return `${parts.find((part) => part.type === 'year')?.value}-${parts.find((part) => part.type === 'month')?.value}`;
}

const BILLING_ACCOUNT_ID_PATTERN = /^bac_[a-f0-9]{24}$/;
const PAYSTACK_CARD_VERIFICATION_CENTS = 100;
const PAYSTACK_MINIMUM_CHARGE_CENTS = 100;

function paymentMethodSummary(snapshot: FirebaseFirestore.QueryDocumentSnapshot) {
  const data = snapshot.data();
  return {
    id: snapshot.id,
    label: data.cardBrand ? `${String(data.cardBrand).slice(0, 32)} •••• ${String(data.last4 || '').slice(-4)}` : `Card •••• ${String(data.last4 || '').slice(-4)}`,
    brand: String(data.cardBrand || ''),
    last4: String(data.last4 || '').slice(-4),
    expiryMonth: Number(data.expiryMonth || 0),
    expiryYear: Number(data.expiryYear || 0),
    role: String(data.role || 'secondary'),
    status: String(data.status || 'inactive'),
  };
}

async function billingAccountForWorkspace(workspaceId: string) {
  const workspaceSnapshot = await db.doc(`workspaces/${workspaceId}`).get();
  const accountId = String(workspaceSnapshot.get('billingAccountId') || '');
  if (!BILLING_ACCOUNT_ID_PATTERN.test(accountId)) return { workspaceSnapshot, accountId: '', accountRef: null, accountSnapshot: null };
  const accountRef = db.doc(`billing_accounts/${accountId}`);
  const accountSnapshot = await accountRef.get();
  return { workspaceSnapshot, accountId, accountRef, accountSnapshot };
}

async function requireActivePaygBilling(workspaceId: string, res: Response): Promise<boolean> {
  const linked = await billingAccountForWorkspace(workspaceId);
  if (!linked.workspaceSnapshot.exists || !linked.accountRef || !linked.accountSnapshot?.exists) {
    res.status(402).json({ error: { code: 'PAYG_BILLING_REQUIRED', message: 'Enable PAYG billing for this workspace before sending WhatsApp messages.' } });
    return false;
  }
  const account = linked.accountSnapshot.data() || {};
  if (account.billingEnabled !== true || account.status !== 'active' || linked.workspaceSnapshot.get('billingStatus') !== 'active') {
    const pastDue = account.status === 'past_due' || linked.workspaceSnapshot.get('billingStatus') === 'past_due';
    res.status(402).json({ error: {
      code: pastDue ? 'PAYG_BILLING_PAST_DUE' : 'PAYG_CARD_REQUIRED',
      message: pastDue ? 'PAYG billing is past due. Update the payment method before sending WhatsApp messages.' : 'Add and verify a payment card to enable PAYG messaging.',
    } });
    return false;
  }
  return true;
}

async function linkedBillingWorkspaces(accountId: string) {
  const collectionPath = billingAccountWorkspaceCollectionPath(accountId);
  if (!collectionPath) return [];
  const snapshot = await db.collection(collectionPath).get();
  return Promise.all(snapshot.docs.map(async (link) => {
    const workspaceId = String(link.get('workspaceId') || link.id);
    const workspaceSnapshot = await db.doc(`workspaces/${workspaceId}`).get();
    return {
      workspaceId,
      name: String(workspaceSnapshot.get('name') || 'Workspace'),
      linkedAt: link.get('linkedAt') || null,
      exists: workspaceSnapshot.exists,
    };
  }));
}

async function loadAccountBillingSummary(accountId: string, fallbackWorkspaceId: string) {
  const window = monthWindowInSouthAfrica(new Date());
  const links = await linkedBillingWorkspaces(accountId);
  const billableLinks = links.filter((link) => link.exists);
  const usageLinks = billableLinks.length
    ? billableLinks
    : accountId ? [] : [{ workspaceId: fallbackWorkspaceId, name: '', linkedAt: null, exists: true }];
  const usages = await Promise.all(usageLinks.map(async (link) => {
    const linkedAtMs = timestampMillis(link.linkedAt);
    const start = linkedAtMs === null ? window.start : new Date(Math.max(window.start.getTime(), linkedAtMs));
    const base = db.collectionGroup('messages')
      .where('workspaceId', '==', link.workspaceId)
      .where('createdAt', '>=', start)
      .where('createdAt', '<', window.end)
      .orderBy('createdAt', 'asc');
    const records: Array<{ documentId: string; data: Record<string, unknown> }> = [];
    let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    let pageSnapshot: FirebaseFirestore.QuerySnapshot;
    do {
      let page = base.limit(1000);
      if (cursor) page = page.startAfter(cursor) as typeof page;
      pageSnapshot = await page.get();
      for (const message of pageSnapshot.docs) {
        cursor = message;
        records.push({ documentId: message.id, data: message.data() });
      }
    } while (pageSnapshot.size === 1000);
    return summarizeBillableMessages(records, window, linkedAtMs === null ? undefined : new Date(linkedAtMs));
  }));
  const currentMonth = usages.reduce((total, usage) => ({
    month: window.month,
    inboundMessages: total.inboundMessages + usage.inboundMessages,
    outboundMessages: total.outboundMessages + usage.outboundMessages,
    amountCents: total.amountCents + usage.amountCents,
    status: 'projected',
  }), { month: window.month, inboundMessages: 0, outboundMessages: 0, amountCents: 0, status: 'projected' });
  const invoiceSnapshots = accountId
    ? await db.collection(`billing_accounts/${accountId}/invoices`).orderBy('month', 'desc').get()
    : null;
  const months = new Map<string, { month: string; inboundMessages: number; outboundMessages: number; amountCents: number; status: string }>();
  for (const invoice of invoiceSnapshots?.docs || []) {
    const data = invoice.data();
    const month = String(data.month || invoice.id);
    if (month === window.month) continue;
    months.set(month, {
      month,
      inboundMessages: Number(data.inboundMessages || 0),
      outboundMessages: Number(data.outboundMessages || 0),
      amountCents: Number(data.amountCents || 0),
      status: String(data.status || 'unpaid'),
    });
  }
  months.set(window.month, currentMonth);
  const outstanding = summarizeOutstandingInvoices([...months.values()]);
  const unpaidTotal = [...months.values()].reduce((total, month) => total + (month.status === 'paid' || month.status === 'projected' ? 0 : month.amountCents), 0);
  const totalDueCents = unpaidTotal + currentMonth.amountCents;
  return { currentMonth, months: [...months.values()].sort((left, right) => right.month.localeCompare(left.month)), totalDueCents, outstandingAmountCents: outstanding.amountCents, outstandingInvoiceMonths: outstanding.months, linkedWorkspaces: links.filter((link) => link.exists) };
}

app.get('/api/workspaces/:workspaceId/billing/accounts', async (req, res) => {
  const workspaceId = req.params.workspaceId;
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator']);
  if (!access) return;
  const [accounts, currentWorkspace] = await Promise.all([
    db.collection('billing_accounts').where('ownerUid', '==', access.uid).get(),
    db.doc(`workspaces/${workspaceId}`).get(),
  ]);
  const items = await Promise.all(accounts.docs.map(async (account) => {
    const data = account.data();
    const linkedWorkspaces = await Promise.all((await linkedBillingWorkspaces(account.id)).filter((item) => item.exists).map(async (item) => {
      const member = await db.doc(`workspaces/${item.workspaceId}/members/${access.uid}`).get();
      return { ...item, canManageWorkspace: ['Owner', 'Administrator'].includes(String(member.get('role') || '')) };
    }));
    return {
      id: account.id,
      name: String(data.name || 'Billing account'),
      status: String(data.status || 'setup_required'),
      billingEnabled: data.billingEnabled === true,
      workspaces: linkedWorkspaces,
    };
  }));
  return res.json({ currentAccountId: String(currentWorkspace.get('billingAccountId') || ''), accounts: items });
});

app.get('/api/workspaces/:workspaceId/billing/summary', async (req, res) => {
  const workspaceId = req.params.workspaceId;
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator']);
  if (!access) return;
  const requestedAccountId = typeof req.query.accountId === 'string' ? req.query.accountId : '';
  let { accountId, accountRef, accountSnapshot } = await billingAccountForWorkspace(workspaceId);
  if (requestedAccountId) {
    if (!BILLING_ACCOUNT_ID_PATTERN.test(requestedAccountId)) return res.status(400).json({ error: { code: 'BILLING_ACCOUNT_ID_INVALID', message: 'Billing account ID is invalid.' } });
    const selectedAccountRef = db.doc(`billing_accounts/${requestedAccountId}`);
    const selectedAccount = await selectedAccountRef.get();
    if (!selectedAccount.exists) return res.status(404).json({ error: { code: 'BILLING_ACCOUNT_NOT_FOUND', message: 'Billing account not found.' } });
    if (selectedAccount.get('ownerUid') !== access.uid) return res.status(403).json({ error: { code: 'BILLING_ACCOUNT_OWNER_REQUIRED', message: 'Only the billing account owner can view its billing details.' } });
    accountId = requestedAccountId;
    accountRef = selectedAccountRef;
    accountSnapshot = selectedAccount;
  }
  const summary = await loadAccountBillingSummary(accountId, workspaceId);
  const currentWindow = monthWindowInSouthAfrica(new Date());
  const currentMonth = summary.currentMonth.month === currentWindow.month
    ? summary.currentMonth
    : { month: currentWindow.month, inboundMessages: 0, outboundMessages: 0, amountCents: 0, status: 'projected' };
  const [methodSnapshot, linkedWorkspaces] = accountRef && accountSnapshot?.exists
    ? await Promise.all([
      accountRef.collection('payment_methods').where('status', '==', 'active').get(),
      Promise.resolve(summary.linkedWorkspaces),
    ])
    : [null, [] as Awaited<typeof summary.linkedWorkspaces>];
  const workspaces = await Promise.all(linkedWorkspaces.map(async (item) => {
    const member = await db.doc(`workspaces/${item.workspaceId}/members/${access.uid}`).get();
    return { ...item, canManageWorkspace: ['Owner', 'Administrator'].includes(String(member.get('role') || '')) };
  }));
  const accountData = accountSnapshot?.data() || {};
  return res.json({
    currency: 'ZAR', rates: PAYG_MESSAGE_RATES_CENTS, currentMonth,
    totalDueCents: summary.totalDueCents,
    outstandingAmountCents: summary.outstandingAmountCents,
    months: summary.months,
    paymentCollectionEnabled: Boolean(await getRuntimeSecret('PAYSTACK_SECRET_KEY')),
    workspaceBillingStatus: accountSnapshot?.exists
      ? String(accountId === String(access.workspace.billingAccountId || '') ? access.workspace.billingStatus || accountData.status || 'setup_required' : accountData.status || 'setup_required')
      : String(access.workspace.billingStatus || 'setup_required'),
    billingAccount: accountSnapshot?.exists ? {
      id: accountId,
      name: String(accountData.name || 'Billing account'),
      status: String(accountData.status || 'setup_required'),
      billingEnabled: accountData.billingEnabled === true,
      paymentMethods: methodSnapshot?.docs.map(paymentMethodSummary) || [],
      workspaces,
      canManageAccount: accountData.ownerUid === access.uid,
    } : null,
  });
});

app.post('/api/workspaces/:workspaceId/billing/accounts', async (req, res) => {
  const workspaceId = req.params.workspaceId;
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator']);
  if (!access) return;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (name.length < 2 || name.length > 100) return res.status(400).json({ error: { code: 'BILLING_ACCOUNT_NAME_INVALID', message: 'Enter a billing account name between 2 and 100 characters.' } });
  const accountId = `bac_${crypto.randomBytes(12).toString('hex')}`;
  const accountRef = db.doc(`billing_accounts/${accountId}`);
  const workspaceRef = db.doc(`workspaces/${workspaceId}`);
  const linkRef = accountRef.collection('workspaces').doc(workspaceId);
  const auditRef = db.doc(`workspaces/${workspaceId}/audit_logs/${crypto.randomBytes(12).toString('hex')}`);
  try {
    await db.runTransaction(async (transaction) => {
      const workspace = await transaction.get(workspaceRef);
      if (!workspace.exists) throw new Error('WORKSPACE_NOT_FOUND');
      const existingAccountId = String(workspace.get('billingAccountId') || '');
      const timestamp = FieldValue.serverTimestamp();
      transaction.create(accountRef, {
        id: accountId, name, ownerUid: access.uid, currency: 'ZAR', cycle: 'monthly',
        status: 'setup_required', billingEnabled: false, primaryPaymentMethodId: '', secondaryPaymentMethodId: '',
        createdAt: timestamp, updatedAt: timestamp,
      });
      if (!existingAccountId) {
        transaction.create(linkRef, { workspaceId, linkedAt: timestamp, linkedByUid: access.uid });
        transaction.update(workspaceRef, { billingAccountId: accountId, billingStatus: 'setup_required', updatedAt: timestamp });
      }
      transaction.create(auditRef, {
        id: auditRef.id, workspaceId, actorUid: access.uid, actorName: `Workspace user ${access.uid}`,
        action: 'billing.account_created', resourceType: 'billing_account', resourceId: accountId,
        summary: `Created PAYG billing account ${name.slice(0, 80)}`, createdAt: timestamp,
      });
    });
    return res.status(201).json({ id: accountId, name, status: 'setup_required', attachedWorkspaceId: (await workspaceRef.get()).get('billingAccountId') === accountId ? workspaceId : null });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'WORKSPACE_ALREADY_LINKED') return res.status(409).json({ error: { code: 'WORKSPACE_ALREADY_BILLED', message: 'This workspace already belongs to a billing account.' } });
    if (message === 'WORKSPACE_NOT_FOUND') return res.status(404).json({ error: { code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' } });
    logger.error('Could not create PAYG billing account', { workspaceId, actorUid: access.uid });
    return res.status(500).json({ error: { code: 'BILLING_ACCOUNT_CREATE_FAILED', message: 'Billing account could not be created. Try again.' } });
  }
});

async function requireBillingUser(req: Request, res: Response) {
  const bearer = req.header('authorization') || '';
  if (!bearer.startsWith('Bearer ')) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
    return null;
  }
  try {
    const user = await getAuth().verifyIdToken(bearer.slice(7).trim(), true);
    const email = resolveVerifiedBillingEmail(user);
    if (!email) {
      res.status(403).json({ error: { code: 'VERIFIED_EMAIL_REQUIRED', message: 'A verified email address is required for billing.' } });
      return null;
    }
    return { uid: user.uid, email };
  } catch {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
    return null;
  }
}

async function requireBillingAccountOwner(accountId: string, uid: string, res: Response) {
  if (!BILLING_ACCOUNT_ID_PATTERN.test(accountId)) {
    res.status(400).json({ error: { code: 'BILLING_ACCOUNT_ID_INVALID', message: 'Billing account ID is invalid.' } });
    return null;
  }
  const accountRef = db.doc(`billing_accounts/${accountId}`);
  const accountSnapshot = await accountRef.get();
  if (!accountSnapshot.exists) {
    res.status(404).json({ error: { code: 'BILLING_ACCOUNT_NOT_FOUND', message: 'Billing account not found.' } });
    return null;
  }
  if (accountSnapshot.get('ownerUid') !== uid) {
    res.status(403).json({ error: { code: 'BILLING_ACCOUNT_OWNER_REQUIRED', message: 'Only the billing account owner can change payment methods or move billed workspaces.' } });
    return null;
  }
  return { accountRef, accountSnapshot };
}

function allowedBillingCallbackOrigin(origin: string): string | null {
  try {
    const url = new URL(origin);
    const allowedHosts = new Set([
      'konnector.bakayise.com', 'admin.konnector.bakayise.com',
      'bakayise-konnector.web.app', 'bakayise-konnector.firebaseapp.com',
      'bakayise-konnector-admin.web.app', 'bakayise-konnector-admin.firebaseapp.com',
    ]);
    return url.protocol === 'https:' && url.origin === origin && allowedHosts.has(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
}

app.post('/api/workspaces/:workspaceId/billing/outstanding-checkout', async (req, res) => {
  const workspaceId = req.params.workspaceId;
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator']);
  if (!access) return;
  if (!access.billingEmail) return res.status(403).json({ error: { code: 'VERIFIED_EMAIL_REQUIRED', message: 'A verified Bakayise account email is required for Paystack billing.' } });
  const accountId = String(access.workspace.billingAccountId || '');
  const owned = await requireBillingAccountOwner(accountId, access.uid, res);
  if (!owned) return;
  const secretKey = await getRuntimeSecret('PAYSTACK_SECRET_KEY');
  if (!secretKey) return res.status(503).json({ error: { code: 'PAYMENT_PROVIDER_UNAVAILABLE', message: 'Paystack payment setup is not configured yet.' } });
  const origin = allowedBillingCallbackOrigin(req.get('origin') || '');
  if (!origin) return res.status(400).json({ error: { code: 'BILLING_CALLBACK_ORIGIN_INVALID', message: 'Billing checkout must start from an authorized Konnector website.' } });

  const summary = await loadAccountBillingSummary(accountId, workspaceId);
  if (summary.outstandingAmountCents <= 0 || summary.outstandingInvoiceMonths.length === 0) {
    return res.status(409).json({ error: { code: 'NO_OUTSTANDING_BALANCE', message: 'There is no invoiced outstanding balance to pay. The current month estimate is not due yet.' } });
  }
  if (summary.outstandingAmountCents < PAYSTACK_MINIMUM_CHARGE_CENTS) {
    return res.status(409).json({ error: { code: 'OUTSTANDING_BALANCE_BELOW_MINIMUM', message: 'Paystack requires a minimum payment of R1.00. This smaller balance will carry forward until it reaches the minimum.' } });
  }
  const reference = `konnector_${crypto.randomBytes(12).toString('hex')}`;
  const transactionRef = db.doc(`paystack_transactions/${reference}`);
  try {
    await transactionRef.create({
      reference, purpose: 'outstanding_balance', status: 'initializing', accountId, workspaceId,
      ownerUid: access.uid, amountCents: summary.outstandingAmountCents, currency: 'ZAR',
      invoiceMonths: summary.outstandingInvoiceMonths, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
  } catch {
    logger.warn('Outstanding Paystack checkout reservation failed', { workspaceId, actorUid: access.uid });
    return res.status(500).json({ error: { code: 'PAYMENT_SETUP_FAILED', message: 'Outstanding balance checkout could not be started. Try again.' } });
  }

  try {
    const callbackUrl = new URL('/billing', origin);
    callbackUrl.searchParams.set('paystack', 'verify_balance');
    callbackUrl.searchParams.set('workspaceId', workspaceId);
    const result = await paystackRequest(secretKey, 'transaction/initialize', {
      body: {
        email: access.billingEmail,
        amount: summary.outstandingAmountCents,
        currency: 'ZAR',
        reference,
        callback_url: callbackUrl.toString(),
        metadata: { purpose: 'konnector_outstanding_balance', billingAccountId: accountId, workspaceId, invoiceMonths: summary.outstandingInvoiceMonths },
      },
    });
    const authorizationUrl = typeof result.authorization_url === 'string' ? result.authorization_url : '';
    let checkout: URL;
    try { checkout = new URL(authorizationUrl); } catch { checkout = new URL('about:blank'); }
    if (checkout.protocol !== 'https:' || checkout.hostname !== 'checkout.paystack.com') throw new Error('PAYSTACK_CHECKOUT_URL_INVALID');
    await transactionRef.update({ status: 'pending', updatedAt: FieldValue.serverTimestamp() });
    return res.status(201).json({ authorizationUrl, reference, amountCents: summary.outstandingAmountCents });
  } catch (error) {
    await transactionRef.set({ status: 'setup_failed', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    logger.warn('Outstanding Paystack checkout initialization failed', {
      workspaceId, actorUid: access.uid,
      httpStatus: error instanceof PaystackRequestError ? error.httpStatus : null,
      providerCode: error instanceof PaystackRequestError ? error.providerCode : null,
      providerMessage: error instanceof PaystackRequestError ? error.providerMessage : null,
    });
    const providerMessage = error instanceof PaystackRequestError ? error.providerMessage : null;
    const message = providerMessage
      ? `Paystack rejected the outstanding balance request: ${providerMessage}. Check the billing details or contact support.`
      : 'Paystack could not start the outstanding balance payment. Try again shortly.';
    return res.status(502).json({ error: { code: 'PAYMENT_SETUP_FAILED', message } });
  }
});

async function setLinkedWorkspaceBillingState(accountId: string, status: 'active' | 'past_due' | 'setup_required' | 'suspended') {
  const links = await db.collection(`billing_accounts/${accountId}/workspaces`).get();
  for (let offset = 0; offset < links.docs.length; offset += 450) {
    const batch = db.batch();
    for (const link of links.docs.slice(offset, offset + 450)) {
      const workspaceId = String(link.get('workspaceId') || link.id);
      batch.set(db.doc(`workspaces/${workspaceId}`), {
        billingStatus: status,
        billingAccountId: accountId,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    await batch.commit();
  }
}

app.post('/api/workspaces/:workspaceId/billing/payment-methods', async (req, res) => {
  const workspaceId = req.params.workspaceId;
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator']);
  if (!access) return;
  if (!access.billingEmail) return res.status(403).json({ error: { code: 'VERIFIED_EMAIL_REQUIRED', message: 'A verified Bakayise account email is required for Paystack billing.' } });
  const accountId = String(access.workspace.billingAccountId || '');
  const owned = await requireBillingAccountOwner(accountId, access.uid, res);
  if (!owned) return;
  const secretKey = await getRuntimeSecret('PAYSTACK_SECRET_KEY');
  if (!secretKey) return res.status(503).json({ error: { code: 'PAYMENT_PROVIDER_UNAVAILABLE', message: 'Paystack payment setup is not configured yet.' } });
  const origin = allowedBillingCallbackOrigin(req.get('origin') || '');
  if (!origin) return res.status(400).json({ error: { code: 'BILLING_CALLBACK_ORIGIN_INVALID', message: 'Billing setup must start from an authorized Konnector website.' } });
  const activeAndPending = await owned.accountRef.collection('payment_methods')
    .where('status', 'in', ['active', 'pending']).limit(3).get();
  if (activeAndPending.size >= 2) return res.status(409).json({ error: { code: 'PAYMENT_METHOD_LIMIT', message: 'A billing account can keep one primary card and one backup card.' } });

  const reference = `konnector_${crypto.randomBytes(12).toString('hex')}`;
  const methodId = `pm_${reference.slice('konnector_'.length)}`;
  const transactionRef = db.doc(`paystack_transactions/${reference}`);
  const methodRef = owned.accountRef.collection('payment_methods').doc(methodId);
  try {
    await db.runTransaction(async (transaction) => {
      const [account, methods] = await Promise.all([
        transaction.get(owned.accountRef),
        transaction.get(owned.accountRef.collection('payment_methods').where('status', 'in', ['active', 'pending']).limit(3)),
      ]);
      if (!account.exists || account.get('ownerUid') !== access.uid) throw new Error('BILLING_ACCOUNT_OWNER_REQUIRED');
      if (methods.size >= 2) throw new Error('PAYMENT_METHOD_LIMIT');
      const timestamp = FieldValue.serverTimestamp();
      transaction.create(methodRef, { id: methodId, accountId, status: 'pending', role: '', createdAt: timestamp, updatedAt: timestamp });
      transaction.create(transactionRef, {
        reference, purpose: 'card_verification', status: 'initializing', accountId, workspaceId,
        ownerUid: access.uid, methodId, amountCents: PAYSTACK_CARD_VERIFICATION_CENTS, currency: 'ZAR',
        createdAt: timestamp, updatedAt: timestamp,
      });
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'PAYMENT_METHOD_LIMIT') return res.status(409).json({ error: { code, message: 'A billing account can keep one primary card and one backup card.' } });
    if (code === 'BILLING_ACCOUNT_OWNER_REQUIRED') return res.status(403).json({ error: { code, message: 'Only the billing account owner can add a payment method.' } });
    logger.error('Paystack card setup reservation failed', { workspaceId, actorUid: access.uid });
    return res.status(500).json({ error: { code: 'PAYMENT_SETUP_FAILED', message: 'Card setup could not be started. Try again.' } });
  }

  try {
    const callbackUrl = new URL('/billing', origin);
    callbackUrl.searchParams.set('paystack', 'verify');
    callbackUrl.searchParams.set('workspaceId', workspaceId);
    const result = await paystackRequest(secretKey, 'transaction/initialize', {
      body: {
        email: access.billingEmail,
        amount: PAYSTACK_CARD_VERIFICATION_CENTS,
        currency: 'ZAR',
        reference,
        callback_url: callbackUrl.toString(),
        metadata: { purpose: 'konnector_card_verification', billingAccountId: accountId, workspaceId },
      },
    });
    const authorizationUrl = typeof result.authorization_url === 'string' ? result.authorization_url : '';
    let checkout: URL;
    try { checkout = new URL(authorizationUrl); } catch { checkout = new URL('about:blank'); }
    if (checkout.protocol !== 'https:' || checkout.hostname !== 'checkout.paystack.com') throw new Error('PAYSTACK_CHECKOUT_URL_INVALID');
    await transactionRef.update({ status: 'pending', updatedAt: FieldValue.serverTimestamp() });
    return res.status(201).json({ authorizationUrl, reference });
  } catch (error) {
    await Promise.all([
      transactionRef.set({ status: 'setup_failed', updatedAt: FieldValue.serverTimestamp() }, { merge: true }),
      methodRef.set({ status: 'setup_failed', updatedAt: FieldValue.serverTimestamp() }, { merge: true }),
    ]);
    logger.warn('Paystack card setup initialization failed', {
      workspaceId, actorUid: access.uid,
      httpStatus: error instanceof PaystackRequestError ? error.httpStatus : null,
      providerCode: error instanceof PaystackRequestError ? error.providerCode : null,
      providerMessage: error instanceof PaystackRequestError ? error.providerMessage : null,
    });
    const providerMessage = error instanceof PaystackRequestError ? error.providerMessage : null;
    const message = providerMessage
      ? `Paystack rejected the R1 card verification request: ${providerMessage}. No workspace billing change was made.`
      : 'Paystack could not start card verification. No workspace billing change was made. Try again shortly.';
    return res.status(502).json({ error: { code: 'PAYMENT_SETUP_FAILED', message } });
  }
});

app.post('/api/billing/paystack/verify', async (req, res) => {
  const user = await requireBillingUser(req, res);
  if (!user) return;
  const reference = typeof req.body?.reference === 'string' ? req.body.reference : '';
  if (!/^konnector_[a-f0-9]{24}$/.test(reference)) return res.status(400).json({ error: { code: 'PAYMENT_REFERENCE_INVALID', message: 'Paystack reference is invalid.' } });
  const transactionRef = db.doc(`paystack_transactions/${reference}`);
  const transactionSnapshot = await transactionRef.get();
  if (!transactionSnapshot.exists || transactionSnapshot.get('ownerUid') !== user.uid) {
    return res.status(404).json({ error: { code: 'PAYMENT_REFERENCE_NOT_FOUND', message: 'Payment was not found for this account.' } });
  }
  const transactionData = transactionSnapshot.data() || {};
  if (transactionData.purpose === 'outstanding_balance') {
    if (transactionData.status === 'completed') return res.json({ status: 'active', message: 'Outstanding balance payment was already applied.' });
    if (transactionData.status !== 'pending') return res.status(409).json({ error: { code: 'PAYMENT_NOT_READY', message: 'This outstanding payment cannot be verified. Start a new payment from Billing.' } });
    const expectedAmount = Number(transactionData.amountCents);
    const accountId = String(transactionData.accountId || '');
    const workspaceId = String(transactionData.workspaceId || '');
    const rawInvoiceMonths: unknown[] = Array.isArray(transactionData.invoiceMonths) ? transactionData.invoiceMonths : [];
    const invoiceMonths = [...new Set(rawInvoiceMonths.filter((month): month is string => typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)))].slice(0, 240);
    if (!BILLING_ACCOUNT_ID_PATTERN.test(accountId) || !/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId) || transactionData.currency !== 'ZAR'
      || !Number.isSafeInteger(expectedAmount) || expectedAmount <= 0 || invoiceMonths.length === 0
      || invoiceMonths.length !== rawInvoiceMonths.length) {
      return res.status(409).json({ error: { code: 'PAYMENT_RECORD_INVALID', message: 'The outstanding payment record could not be verified. Contact support before paying again.' } });
    }
    const secretKey = await getRuntimeSecret('PAYSTACK_SECRET_KEY');
    if (!secretKey) return res.status(503).json({ error: { code: 'PAYMENT_PROVIDER_UNAVAILABLE', message: 'Paystack payment setup is not configured yet.' } });
    let verified: Record<string, unknown>;
    try {
      verified = await paystackRequest(secretKey, `transaction/verify/${encodeURIComponent(reference)}`);
    } catch (error) {
      logger.warn('Paystack outstanding payment verification failed', { reference, httpStatus: error instanceof PaystackRequestError ? error.httpStatus : null });
      return res.status(502).json({ error: { code: 'PAYMENT_VERIFICATION_FAILED', message: 'Paystack could not confirm this payment. Try again shortly.' } });
    }
    if (!isSuccessfulPaystackCharge(verified, expectedAmount, reference)) {
      if (verified.status === 'failed' || verified.status === 'abandoned') {
        await transactionRef.set({ status: 'failed', providerStatus: String(verified.status), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        return res.status(402).json({ error: { code: 'OUTSTANDING_PAYMENT_FAILED', message: 'Paystack did not complete the payment. Your outstanding balance remains due.' } });
      }
      if (verified.status === 'success') return res.status(409).json({ error: { code: 'PAYMENT_DETAILS_MISMATCH', message: 'Paystack reported a successful payment with different amount or currency details. Contact support before paying again.' } });
      return res.status(202).json({ status: 'pending', message: 'Paystack has not confirmed the payment yet. Refresh Billing shortly.' });
    }
    const customer = verified.customer && typeof verified.customer === 'object' ? verified.customer as Record<string, unknown> : {};
    if (typeof customer.email === 'string' && customer.email.trim().toLowerCase() !== user.email.trim().toLowerCase()) {
      return res.status(403).json({ error: { code: 'PAYMENT_CUSTOMER_MISMATCH', message: 'The Paystack payment email does not match the signed-in billing account.' } });
    }
    const accountRef = db.doc(`billing_accounts/${accountId}`);
    const account = await accountRef.get();
    if (!account.exists || account.get('ownerUid') !== user.uid) return res.status(403).json({ error: { code: 'BILLING_ACCOUNT_OWNER_REQUIRED', message: 'The signed-in user no longer owns this billing account.' } });
    try {
      await settleBillingInvoices(accountRef, `manual_${reference}`, invoiceMonths, reference, expectedAmount);
      const refreshedSummary = await loadAccountBillingSummary(accountId, workspaceId);
      const nextStatus = refreshedSummary.outstandingAmountCents > 0 ? 'past_due' : 'active';
      await markBillingAccountState(accountId, nextStatus);
      const auditRef = db.doc(`workspaces/${workspaceId}/audit_logs/${reference}`);
      await auditRef.set({
        id: auditRef.id, workspaceId, actorUid: user.uid, actorName: `Workspace user ${user.uid}`,
        action: 'billing.outstanding_balance_paid', resourceType: 'billing_account', resourceId: accountId,
        summary: `Paid ${invoiceMonths.length} outstanding PAYG invoice${invoiceMonths.length === 1 ? '' : 's'} through Paystack.`,
        amountCents: expectedAmount, currency: 'ZAR', createdAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      await transactionRef.set({ status: 'completed', providerStatus: 'success', completedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return res.json({ status: nextStatus, message: nextStatus === 'active' ? 'Outstanding balance paid. PAYG messaging is active again.' : 'Payment was recorded. Some invoices remain unpaid.' });
    } catch {
      logger.error('Verified outstanding Paystack payment could not be applied', { reference, workspaceId, actorUid: user.uid });
      return res.status(503).json({ error: { code: 'PAYMENT_SETTLEMENT_FAILED', message: 'Paystack confirmed the charge, but Konnector could not finish applying it. Do not pay again; contact support.' } });
    }
  }
  if (transactionData.purpose !== 'card_verification') {
    return res.status(404).json({ error: { code: 'PAYMENT_REFERENCE_NOT_FOUND', message: 'Payment was not found for this account.' } });
  }
  if (transactionData.status === 'completed') return res.json({ status: 'active', message: 'Payment method is ready for PAYG billing.' });
  if (transactionData.status === 'refund_requested') return res.status(202).json({ status: 'pending', message: 'The card was verified; its R1 verification refund is being processed.' });
  if (transactionData.status === 'refund_uncertain') return res.status(409).json({ error: { code: 'VERIFICATION_REFUND_REVIEW_REQUIRED', message: 'Paystack accepted or timed out during the R1 refund request. Contact support before retrying this card setup.' } });
  if (transactionData.status !== 'pending') return res.status(409).json({ error: { code: 'PAYMENT_NOT_READY', message: 'This card verification cannot be completed. Start card setup again.' } });

  const secretKey = await getRuntimeSecret('PAYSTACK_SECRET_KEY');
  if (!secretKey) return res.status(503).json({ error: { code: 'PAYMENT_PROVIDER_UNAVAILABLE', message: 'Paystack payment setup is not configured yet.' } });
  let verified: Record<string, unknown>;
  try {
    verified = await paystackRequest(secretKey, `transaction/verify/${encodeURIComponent(reference)}`);
  } catch (error) {
    logger.warn('Paystack transaction verification failed', { reference, httpStatus: error instanceof PaystackRequestError ? error.httpStatus : null });
    return res.status(502).json({ error: { code: 'PAYMENT_VERIFICATION_FAILED', message: 'Paystack could not confirm the card charge. Try again shortly.' } });
  }
  if (verified.status !== 'success' || Number(verified.amount) !== PAYSTACK_CARD_VERIFICATION_CENTS || verified.currency !== 'ZAR' || verified.reference !== reference) {
    return res.status(402).json({ error: { code: 'CARD_VERIFICATION_NOT_SUCCESSFUL', message: 'Paystack has not confirmed the R1 card verification charge.' } });
  }
  const customer = verified.customer && typeof verified.customer === 'object' ? verified.customer as Record<string, unknown> : {};
  if (typeof customer.email === 'string' && customer.email.trim().toLowerCase() !== user.email.trim().toLowerCase()) {
    return res.status(403).json({ error: { code: 'PAYMENT_CUSTOMER_MISMATCH', message: 'The verified payment email does not match the signed-in billing account.' } });
  }
  const authorization = verified.authorization && typeof verified.authorization === 'object' ? verified.authorization as Record<string, unknown> : {};
  const authorizationCode = typeof authorization.authorization_code === 'string' ? authorization.authorization_code : '';
  const last4 = typeof authorization.last4 === 'string' ? authorization.last4 : '';
  if (authorization.reusable !== true || !authorizationCode || !/^\d{4}$/.test(last4)) {
    await transactionRef.set({ status: 'not_reusable', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return res.status(422).json({ error: { code: 'CARD_NOT_REUSABLE', message: 'Paystack did not return a reusable card authorization. Try a different card.' } });
  }

  try {
    let refundClaimed = false;
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(transactionRef);
      if (!current.exists || current.get('ownerUid') !== user.uid) throw new Error('PAYMENT_REFERENCE_NOT_FOUND');
      if (current.get('status') === 'completed' || current.get('status') === 'refund_requested') return;
      if (current.get('status') !== 'pending') throw new Error('PAYMENT_NOT_READY');
      transaction.update(transactionRef, {
        status: 'refund_requested', refundRequestStartedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        cardBrand: String(authorization.brand || '').slice(0, 32), last4,
        expiryMonth: Number(authorization.exp_month || 0), expiryYear: Number(authorization.exp_year || 0),
      });
      refundClaimed = true;
    });
    if (!refundClaimed) {
      const latest = await transactionRef.get();
      if (latest.get('status') === 'completed') return res.json({ status: 'active', message: 'Payment method is ready for PAYG billing.' });
      if (latest.get('status') === 'refund_requested') return res.status(202).json({ status: 'pending', message: 'The card was verified; its R1 verification refund is being processed.' });
      return res.status(409).json({ error: { code: 'PAYMENT_NOT_READY', message: 'This card verification is already being processed or cannot be completed.' } });
    }
  } catch {
    const latest = await transactionRef.get();
    if (latest.get('status') === 'completed') return res.json({ status: 'active', message: 'Payment method is ready for PAYG billing.' });
    if (latest.get('status') === 'refund_requested') return res.status(202).json({ status: 'pending', message: 'The card was verified; its R1 verification refund is being processed.' });
    return res.status(409).json({ error: { code: 'PAYMENT_NOT_READY', message: 'This card verification is already being processed or cannot be completed.' } });
  }

  try {
    const refund = await paystackRequest(secretKey, 'refund', {
      body: { transaction: reference, amount: PAYSTACK_CARD_VERIFICATION_CENTS, currency: 'ZAR', customer_note: 'Konnector PAYG card verification refund' },
    });
    const accountId = String(transactionData.accountId || '');
    const methodId = String(transactionData.methodId || '');
    const accountRef = db.doc(`billing_accounts/${accountId}`);
    const methodRef = accountRef.collection('payment_methods').doc(methodId);
    const auditRef = db.doc(`workspaces/${String(transactionData.workspaceId)}/audit_logs/${crypto.randomBytes(12).toString('hex')}`);
    await db.runTransaction(async (transaction) => {
      const [account, method, currentPayment] = await Promise.all([
        transaction.get(accountRef), transaction.get(methodRef), transaction.get(transactionRef),
      ]);
      if (!account.exists || account.get('ownerUid') !== user.uid || !method.exists || currentPayment.get('status') !== 'refund_requested') throw new Error('BILLING_SETUP_STATE_CHANGED');
      const primaryMethodId = String(account.get('primaryPaymentMethodId') || '');
      const secondaryMethodId = String(account.get('secondaryPaymentMethodId') || '');
      const role = primaryMethodId ? (secondaryMethodId ? '' : 'secondary') : 'primary';
      if (!role) throw new Error('PAYMENT_METHOD_LIMIT');
      const nextPrimary = role === 'primary' ? methodId : primaryMethodId;
      const nextSecondary = role === 'secondary' ? methodId : secondaryMethodId;
      transaction.update(methodRef, {
        status: 'active', role, authorizationCode, email: user.email, customerCode: String(customer.customer_code || '').slice(0, 128),
        cardBrand: String(authorization.brand || '').slice(0, 32), last4,
        expiryMonth: Number(authorization.exp_month || 0), expiryYear: Number(authorization.exp_year || 0),
        verificationReference: reference, verificationRefundStatus: String(refund.status || 'pending'),
        updatedAt: FieldValue.serverTimestamp(),
      });
      transaction.update(accountRef, {
        primaryPaymentMethodId: nextPrimary, secondaryPaymentMethodId: nextSecondary,
        status: account.get('status') === 'past_due' ? 'past_due' : 'active',
        billingEnabled: true, updatedAt: FieldValue.serverTimestamp(),
      });
      transaction.update(transactionRef, {
        status: 'completed', refundStatus: String(refund.status || 'pending'), completedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      });
      transaction.create(auditRef, {
        id: auditRef.id, workspaceId: String(transactionData.workspaceId), actorUid: user.uid,
        actorName: `Workspace user ${user.uid}`, action: 'billing.payment_method_added', resourceType: 'billing_account',
        resourceId: accountId, summary: `Added a ${role} PAYG payment method ending in ${last4}.`, createdAt: FieldValue.serverTimestamp(),
      });
    });
    const updatedAccount = await db.doc(`billing_accounts/${String(transactionData.accountId)}`).get();
    const updatedStatus = updatedAccount.get('status') === 'past_due' ? 'past_due' : 'active';
    await setLinkedWorkspaceBillingState(String(transactionData.accountId), updatedStatus);
    return res.json({ status: updatedStatus, message: updatedStatus === 'past_due' ? 'Card saved. Pay the outstanding balance to resume messaging.' : 'Your card is ready for PAYG billing.', card: { brand: String(authorization.brand || ''), last4, refundStatus: String(refund.status || 'pending') } });
  } catch (error) {
    if (error instanceof PaystackRequestError) {
      await transactionRef.set({ status: 'refund_uncertain', refundHttpStatus: error.httpStatus, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      logger.warn('Paystack verification refund was not confirmed', { reference, httpStatus: error.httpStatus });
      return res.status(502).json({ error: { code: 'VERIFICATION_REFUND_UNCONFIRMED', message: 'The card charge succeeded, but Paystack did not confirm its R1 refund. Do not retry this card setup; contact support.' } });
    }
    await transactionRef.set({ status: 'refund_uncertain', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    logger.error('Verified Paystack payment method could not be finalized', { reference });
    return res.status(503).json({ error: { code: 'PAYMENT_METHOD_FINALIZATION_FAILED', message: 'The R1 refund was accepted but Konnector could not finish saving the card. Contact support before retrying.' } });
  }
});

app.post('/api/workspaces/:workspaceId/billing/accounts/:accountId/workspaces', async (req, res) => {
  const workspaceId = req.params.workspaceId;
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator']);
  if (!access) return;
  const accountId = req.params.accountId;
  const targetWorkspaceId = typeof req.body?.targetWorkspaceId === 'string' ? req.body.targetWorkspaceId : '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(targetWorkspaceId)) return res.status(400).json({ error: { code: 'TARGET_WORKSPACE_INVALID', message: 'Choose a valid workspace to add to this billing account.' } });
  const owned = await requireBillingAccountOwner(accountId, access.uid, res);
  if (!owned) return;
  const targetWorkspaceRef = db.doc(`workspaces/${targetWorkspaceId}`);
  const targetMemberRef = targetWorkspaceRef.collection('members').doc(access.uid);
  const targetLinkRef = owned.accountRef.collection('workspaces').doc(targetWorkspaceId);
  const auditRef = db.doc(`workspaces/${targetWorkspaceId}/audit_logs/${crypto.randomBytes(12).toString('hex')}`);
  try {
    await db.runTransaction(async (transaction) => {
      const [target, member, account] = await Promise.all([
        transaction.get(targetWorkspaceRef), transaction.get(targetMemberRef), transaction.get(owned.accountRef),
      ]);
      if (!account.exists || account.get('ownerUid') !== access.uid) throw new Error('BILLING_ACCOUNT_OWNER_REQUIRED');
      if (!target.exists || !['Owner', 'Administrator'].includes(String(member.get('role') || ''))) throw new Error('TARGET_WORKSPACE_ACCESS_REQUIRED');
      const previousAccountId = String(target.get('billingAccountId') || '');
      if (previousAccountId === accountId) return;
      const previousAccountRef = previousAccountId && BILLING_ACCOUNT_ID_PATTERN.test(previousAccountId)
        ? db.doc(`billing_accounts/${previousAccountId}`) : null;
      const previousAccount = previousAccountRef ? await transaction.get(previousAccountRef) : null;
      if (previousAccountId && (!previousAccount?.exists || previousAccount.get('ownerUid') !== access.uid)) throw new Error('PREVIOUS_BILLING_ACCOUNT_OWNER_REQUIRED');
      if (previousAccountRef) {
        transaction.delete(previousAccountRef.collection('workspaces').doc(targetWorkspaceId));
      }
      const status = account.get('status') === 'active' && account.get('billingEnabled') === true ? 'active' : 'setup_required';
      const timestamp = FieldValue.serverTimestamp();
      transaction.set(targetLinkRef, { workspaceId: targetWorkspaceId, linkedAt: timestamp, linkedByUid: access.uid });
      transaction.update(targetWorkspaceRef, { billingAccountId: accountId, billingStatus: status, updatedAt: timestamp });
      transaction.create(auditRef, {
        id: auditRef.id, workspaceId: targetWorkspaceId, actorUid: access.uid,
        actorName: `Workspace user ${access.uid}`, action: 'billing.workspace_moved', resourceType: 'billing_account',
        resourceId: accountId, summary: 'Moved workspace into a PAYG billing account.', createdAt: timestamp,
      });
    });
    return res.json({ workspaceId: targetWorkspaceId, billingAccountId: accountId });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const status = code === 'TARGET_WORKSPACE_ACCESS_REQUIRED' ? 403 : code === 'PREVIOUS_BILLING_ACCOUNT_OWNER_REQUIRED' ? 409 : 409;
    return res.status(status).json({ error: { code: code || 'BILLING_WORKSPACE_MOVE_FAILED', message: code === 'PREVIOUS_BILLING_ACCOUNT_OWNER_REQUIRED' ? 'The old billing account owner must authorize this move.' : 'Workspace could not be moved into this billing account.' } });
  }
});

app.delete('/api/workspaces/:workspaceId/billing/workspaces/:targetWorkspaceId', async (req, res) => {
  const workspaceId = req.params.workspaceId;
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator']);
  if (!access) return;
  const accountId = String(access.workspace.billingAccountId || '');
  const owned = await requireBillingAccountOwner(accountId, access.uid, res);
  if (!owned) return;
  const targetWorkspaceId = req.params.targetWorkspaceId;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(targetWorkspaceId)) return res.status(400).json({ error: { code: 'TARGET_WORKSPACE_INVALID', message: 'Workspace ID is invalid.' } });
  const targetWorkspaceRef = db.doc(`workspaces/${targetWorkspaceId}`);
  const targetMemberRef = targetWorkspaceRef.collection('members').doc(access.uid);
  const targetMember = await targetMemberRef.get();
  if (!['Owner', 'Administrator'].includes(String(targetMember.get('role') || ''))) return res.status(403).json({ error: { code: 'TARGET_WORKSPACE_ACCESS_REQUIRED', message: 'You must be an owner or administrator of the workspace to unlink it.' } });
  const linkRef = owned.accountRef.collection('workspaces').doc(targetWorkspaceId);
  const auditRef = db.doc(`workspaces/${targetWorkspaceId}/audit_logs/${crypto.randomBytes(12).toString('hex')}`);
  try {
    await db.runTransaction(async (transaction) => {
      const [target, link] = await Promise.all([transaction.get(targetWorkspaceRef), transaction.get(linkRef)]);
      if (!target.exists || target.get('billingAccountId') !== accountId || !link.exists) throw new Error('BILLING_LINK_NOT_FOUND');
      const timestamp = FieldValue.serverTimestamp();
      transaction.delete(linkRef);
      transaction.update(targetWorkspaceRef, { billingAccountId: FieldValue.delete(), billingStatus: 'inactive', updatedAt: timestamp });
      transaction.create(auditRef, {
        id: auditRef.id, workspaceId: targetWorkspaceId, actorUid: access.uid,
        actorName: `Workspace user ${access.uid}`, action: 'billing.workspace_unlinked', resourceType: 'billing_account',
        resourceId: accountId, summary: 'Removed workspace from a PAYG billing account.', createdAt: timestamp,
      });
    });
  } catch {
    return res.status(409).json({ error: { code: 'BILLING_LINK_NOT_FOUND', message: 'The workspace is no longer attached to this billing account.' } });
  }
  return res.status(204).send();
});

app.post('/api/workspaces/:workspaceId/billing/payment-methods/:methodId/primary', async (req, res) => {
  const workspaceId = req.params.workspaceId;
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator']);
  if (!access) return;
  const accountId = String(access.workspace.billingAccountId || '');
  const owned = await requireBillingAccountOwner(accountId, access.uid, res);
  if (!owned) return;
  const methodId = req.params.methodId;
  const methodRef = owned.accountRef.collection('payment_methods').doc(methodId);
  const methodSnapshot = await methodRef.get();
  if (!methodSnapshot.exists || methodSnapshot.get('status') !== 'active') return res.status(404).json({ error: { code: 'PAYMENT_METHOD_NOT_FOUND', message: 'Active payment method not found.' } });
  const currentPrimary = String(owned.accountSnapshot.get('primaryPaymentMethodId') || '');
  const currentSecondary = String(owned.accountSnapshot.get('secondaryPaymentMethodId') || '');
  const nextPrimary = methodId;
  const nextSecondary = currentPrimary && currentPrimary !== methodId ? currentPrimary : currentSecondary === methodId ? '' : currentSecondary;
  const batch = db.batch();
  batch.update(owned.accountRef, { primaryPaymentMethodId: nextPrimary, secondaryPaymentMethodId: nextSecondary, updatedAt: FieldValue.serverTimestamp() });
  batch.update(methodRef, { role: 'primary', updatedAt: FieldValue.serverTimestamp() });
  if (nextSecondary) batch.update(owned.accountRef.collection('payment_methods').doc(nextSecondary), { role: 'secondary', updatedAt: FieldValue.serverTimestamp() });
  await batch.commit();
  return res.json({ primaryPaymentMethodId: nextPrimary, secondaryPaymentMethodId: nextSecondary });
});

app.delete('/api/workspaces/:workspaceId/billing/payment-methods/:methodId', async (req, res) => {
  const workspaceId = req.params.workspaceId;
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator']);
  if (!access) return;
  const accountId = String(access.workspace.billingAccountId || '');
  const owned = await requireBillingAccountOwner(accountId, access.uid, res);
  if (!owned) return;
  const methodId = req.params.methodId;
  const methodRef = owned.accountRef.collection('payment_methods').doc(methodId);
  const methodSnapshot = await methodRef.get();
  if (!methodSnapshot.exists || methodSnapshot.get('status') !== 'active') return res.status(404).json({ error: { code: 'PAYMENT_METHOD_NOT_FOUND', message: 'Active payment method not found.' } });
  const primary = String(owned.accountSnapshot.get('primaryPaymentMethodId') || '');
  const secondary = String(owned.accountSnapshot.get('secondaryPaymentMethodId') || '');
  if (methodId === primary && !secondary) return res.status(409).json({ error: { code: 'BACKUP_CARD_REQUIRED', message: 'Add a replacement card before removing the primary card.' } });
  const nextPrimary = methodId === primary ? secondary : primary;
  const nextSecondary = methodId === secondary ? '' : secondary;
  const batch = db.batch();
  batch.delete(methodRef);
  batch.update(owned.accountRef, {
    primaryPaymentMethodId: nextPrimary, secondaryPaymentMethodId: nextSecondary,
    ...(nextPrimary ? {} : { status: 'setup_required', billingEnabled: false }),
    updatedAt: FieldValue.serverTimestamp(),
  });
  if (nextPrimary && methodId === primary) batch.update(owned.accountRef.collection('payment_methods').doc(nextPrimary), { role: 'primary', updatedAt: FieldValue.serverTimestamp() });
  await batch.commit();
  if (!nextPrimary) await setLinkedWorkspaceBillingState(accountId, 'setup_required');
  return res.status(204).send();
});

app.post('/api/workspaces/:workspaceId/billing/collect', async (req, res) => {
  const workspaceId = req.params.workspaceId;
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator']);
  if (!access) return;
  const accountId = String(access.workspace.billingAccountId || '');
  const owned = await requireBillingAccountOwner(accountId, access.uid, res);
  if (!owned) return;
  const secretKey = await getRuntimeSecret('PAYSTACK_SECRET_KEY');
  if (!secretKey) return res.status(503).json({ error: { code: 'PAYMENT_PROVIDER_UNAVAILABLE', message: 'Paystack payment setup is not configured yet.' } });
  try {
    const currentMonth = monthWindowInSouthAfrica(new Date()).month;
    const previousMonth = previousMonthWindowInSouthAfrica(new Date());
    await chargeOneBillingAccount(owned.accountSnapshot, secretKey, currentMonth, previousMonth, true);
    const refreshed = await owned.accountRef.get();
    return res.json({ status: String(refreshed.get('status') || 'past_due') });
  } catch (error) {
    logger.warn('Manual PAYG collection attempt failed', { accountId, actorUid: access.uid, errorType: error instanceof Error ? error.name : 'UnknownError' });
    return res.status(502).json({ error: { code: 'PAYG_COLLECTION_FAILED', message: 'The outstanding balance could not be collected. Check the payment method and try again.' } });
  }
});

async function getIntegrationToken(workspaceId: string, integrationId: string, integration: FirebaseFirestore.DocumentData) {
  const privateSnap = await db.doc(privateCredentialDocumentPath(workspaceId, integrationId)).get();
  if (!privateSnap.exists || privateSnap.get('wabaId') !== integration.wabaId ||
      privateSnap.get('phoneNumberId') !== integration.phoneNumberId) return '';
  if (privateSnap.get('internalTestAccount') === true && privateSnap.get('usesPlatformTestCredential') === true) {
    const configSnapshot = await db.doc(INTERNAL_META_TEST_CONFIG_PATH).get();
    if (!configSnapshot.exists || !isCanonicalInternalMetaTestAsset(configSnapshot.data() || {}, workspaceId, integrationId, String(integration.wabaId || ''), String(integration.phoneNumberId || ''))) return '';
    const workspaceSnapshot = await db.doc(`workspaces/${workspaceId}`).get();
    if (!workspaceSnapshot.exists) return '';
    const binding = resolveVerifiedInternalMetaBinding(
      configSnapshot.data() || {},
      { id: workspaceSnapshot.id, ...workspaceSnapshot.data() },
      { id: integrationId, workspaceId, ...integration },
      privateSnap.data() || {},
    );
    if (!binding.connected) return '';
    return getRuntimeSecret('META_SYSTEM_USER_TOKEN');
  }
  if (typeof privateSnap.get('customerBusinessTokenEncrypted') !== 'string') return '';
  const expiryValue = privateSnap.get('credentialsExpiresAt');
  const expiryMillis = expiryValue && typeof expiryValue.toMillis === 'function' ? expiryValue.toMillis()
    : expiryValue instanceof Date ? expiryValue.getTime()
      : typeof expiryValue === 'number' ? expiryValue
        : typeof expiryValue === 'string' ? Date.parse(expiryValue) : 0;
  if (expiryMillis > 0 && expiryMillis <= Date.now()) {
    await db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`).set({ status: 'action_required', credentialStatus: 'expired', healthStatus: 'degraded', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return '';
  }
  const masterKey = await getRuntimeSecret('KONNECTOR_MASTER_KEY');
  return masterKey ? decryptCustomerToken(privateSnap.get('customerBusinessTokenEncrypted'), masterKey) : '';
}

/** Admin-only connection revalidation can repair stale validation markers after a live Meta check. */
async function getInternalMetaTokenForValidation(resources: NonNullable<Awaited<ReturnType<typeof loadInternalMetaTestResources>>>) {
  const integration = resources.integrationSnapshot.data() || {};
  const credentials = resources.credentialsSnapshot.data() || {};
  if (resources.integrationId !== INTERNAL_META_TEST_INTEGRATION_ID ||
      !internalMetaConfigMatchesDocuments(resources.config, integration, credentials)) return '';
  const workspaceSnapshot = await db.doc(`workspaces/${resources.workspaceId}`).get();
  const workspace = workspaceSnapshot.data() || {};
  if (!workspaceSnapshot.exists || workspace.isReviewWorkspace !== true || workspace.environmentMode !== 'test' || workspace.status !== 'active') return '';
  return getRuntimeSecret('META_SYSTEM_USER_TOKEN');
}

async function ensureInternalReviewWorkspace(user: { uid: string; email?: string; name?: string }) {
  const suffix = crypto.createHash('sha256').update(user.uid).digest('hex').slice(0, 24);
  const workspaceId = `review_${suffix}`;
  const workspaceRef = db.doc(`workspaces/${workspaceId}`);
  const memberRef = db.doc(`workspaces/${workspaceId}/members/${user.uid}`);
  const workspaceName = 'Konnector Meta Review Test Workspace';
  await db.runTransaction(async (transaction) => {
    const [workspace, member] = await Promise.all([transaction.get(workspaceRef), transaction.get(memberRef)]);
    if (workspace.exists && (workspace.get('ownerId') !== user.uid || workspace.get('isReviewWorkspace') !== true)) {
      throw new Error('REVIEW_WORKSPACE_CONFLICT');
    }
    const timestamp = FieldValue.serverTimestamp();
    if (!workspace.exists) transaction.create(workspaceRef, {
      id: workspaceId, name: workspaceName, slug: `meta-review-${suffix.slice(0, 12)}`,
      ownerId: user.uid, industry: 'Internal Meta review testing', country: 'ZA', currency: 'ZAR',
      environmentMode: 'test', status: 'active', isReviewWorkspace: true, dataRetentionDays: 365,
      apiRateLimitPlan: 'free', deletionStatus: 'active', createdAt: timestamp, updatedAt: timestamp,
    });
    if (!member.exists) transaction.create(memberRef, {
      uid: user.uid, workspaceId, displayName: user.name || user.email || 'Platform Administrator',
      ...(user.email ? { email: user.email } : {}), role: 'Owner', createdAt: timestamp, updatedAt: timestamp,
    });
  });
  return { id: workspaceId, name: workspaceName, isReviewWorkspace: true };
}

async function ensureInternalReviewWorkspaceMembership(user: { uid: string; email?: string; name?: string }, workspaceId: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId)) return null;
  const workspaceRef = db.doc(`workspaces/${workspaceId}`);
  const memberRef = db.doc(`workspaces/${workspaceId}/members/${user.uid}`);
  return db.runTransaction(async (transaction) => {
    const [workspace, member] = await Promise.all([transaction.get(workspaceRef), transaction.get(memberRef)]);
    if (!workspace.exists || workspace.get('isReviewWorkspace') !== true) return null;
    const currentRole = member.exists ? String(member.get('role') || '') : '';
    const role = workspace.get('ownerId') === user.uid
      ? 'Owner'
      : ['Owner', 'Administrator', 'Developer'].includes(currentRole) ? currentRole : 'Developer';
    const timestamp = FieldValue.serverTimestamp();
    if (!member.exists) {
      transaction.create(memberRef, {
        uid: user.uid,
        workspaceId,
        displayName: user.name || user.email || 'Platform Administrator',
        ...(user.email ? { email: user.email } : {}),
        role,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    } else if (currentRole !== role) {
      transaction.update(memberRef, { role, updatedAt: timestamp });
    }
    return { name: String(workspace.get('name') || 'Konnector Meta Review Test Workspace'), role };
  });
}

async function requirePlatformAdmin(req: Request, res: Response) {
  const bearer = req.header('authorization') || '';
  if (!bearer.startsWith('Bearer ')) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
    return null;
  }
  let user;
  try { user = await getAuth().verifyIdToken(bearer.slice(7).trim(), true); }
  catch {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
    return null;
  }
  if (user.email_verified !== true) {
    res.status(403).json({ error: { code: 'EMAIL_NOT_VERIFIED', message: 'A verified account is required.' } });
    return null;
  }
  const adminRecord = await db.doc(`admins/${user.uid}`).get();
  const allowlisted = typeof user.email === 'string' && PLATFORM_ADMIN_EMAILS.has(user.email.trim().toLowerCase());
  if (!allowlisted && !adminRecord.exists) {
    res.status(403).json({ error: { code: 'ADMIN_REQUIRED', message: 'Platform administrator privileges are required.' } });
    return null;
  }
  return user;
}

async function recordInternalMetaError(operation: string, error: unknown, sensitiveValues: string[] = []) {
  const safe = sanitizeMetaError(error, sensitiveValues);
  const ref = db.doc(INTERNAL_META_TEST_CONFIG_PATH);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const current = Array.isArray(snapshot.data()?.recentMetaErrors) ? snapshot.data()!.recentMetaErrors as Record<string, unknown>[] : [];
    transaction.set(ref, {
      recentMetaErrors: [{ operation, ...safe, occurredAt: new Date().toISOString() }, ...current].slice(0, 8),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
  logger.warn('Internal Meta test API operation failed', { operation, category: safe.category, stage: safe.stage, httpStatus: safe.httpStatus, metaCode: safe.metaCode, metaSubcode: safe.metaSubcode });
  return safe;
}

async function updateInternalMetaTestDiagnostics(workspaceId: string, integrationId: string, values: Record<string, unknown>) {
  const ref = db.doc(INTERNAL_META_TEST_CONFIG_PATH);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.get('workspaceId') !== workspaceId || snapshot.get('integrationId') !== integrationId) return;
    transaction.set(ref, { ...values, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
}

async function loadInternalMetaTestResources() {
  const configRef = db.doc(INTERNAL_META_TEST_CONFIG_PATH);
  const configSnapshot = await configRef.get();
  if (!configSnapshot.exists) return null;
  const config = configSnapshot.data() || {};
  const workspaceId = typeof config.workspaceId === 'string' ? config.workspaceId : '';
  const integrationId = typeof config.integrationId === 'string' ? config.integrationId : '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId) || !/^[A-Za-z0-9_-]{1,128}$/.test(integrationId)) return null;
  const paths = internalMetaTestDocumentPaths(workspaceId, integrationId);
  const [integrationSnapshot, credentialsSnapshot] = await Promise.all([
    db.doc(paths.integration).get(),
    db.doc(paths.privateCredentials).get(),
  ]);
  return {
    configRef,
    config,
    workspaceId,
    integrationId,
    integrationSnapshot,
    credentialsSnapshot,
  };
}

function deletedWabaTombstonePath(wabaId: string): string {
  const id = crypto.createHash('sha256').update(wabaId, 'utf8').digest('hex');
  return `meta_deleted_waba_tombstones/${id}`;
}

async function requireRecentVerifiedUser(req: Request, res: Response) {
  const bearer = req.header('authorization') || '';
  if (!bearer.startsWith('Bearer ')) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
    return null;
  }
  try {
    const decoded = await getAuth().verifyIdToken(bearer.slice(7).trim(), true);
    if (decoded.email_verified !== true) {
      res.status(403).json({ error: { code: 'EMAIL_NOT_VERIFIED', message: 'A verified account is required.' } });
      return null;
    }
    if (!hasRecentAuthTime(decoded.auth_time)) {
      res.status(401).json({ error: { code: 'RECENT_AUTH_REQUIRED', message: 'Sign in again before requesting deletion.' } });
      return null;
    }
    return decoded;
  } catch {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
    return null;
  }
}

async function enqueueDeletionTask(data: Record<string, string>) {
  const project = process.env.GCLOUD_PROJECT || '';
  if (!project) throw new Error('Deletion task project is unavailable');
  const queue = tasksClient.queuePath(project, 'europe-west1', 'processDataDeletion');
  await tasksClient.createTask({
    parent: queue,
    task: {
      httpRequest: {
        httpMethod: 'POST',
        url: `https://europe-west1-${project}.cloudfunctions.net/processDataDeletion`,
        headers: { 'Content-Type': 'application/json' },
        body: Buffer.from(JSON.stringify(data)).toString('base64'),
        oidcToken: { serviceAccountEmail: `${project}@appspot.gserviceaccount.com` },
      },
    },
  });
}

app.post('/api/deletion/workspaces/:workspaceId', async (req, res) => {
  const user = await requireRecentVerifiedUser(req, res);
  if (!user) return;
  const workspaceId = req.params.workspaceId;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId)) {
    return res.status(400).json({ error: { code: 'INVALID_WORKSPACE', message: 'Workspace ID is invalid.' } });
  }
  const workspaceRef = db.doc(`workspaces/${workspaceId}`);
  const workspace = await workspaceRef.get();
  if (!workspace.exists) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Workspace not found.' } });
  const workspaceData = workspace.data() || {};
  const member = await db.doc(`workspaces/${workspaceId}/members/${user.uid}`).get();
  if (workspaceData.ownerId !== user.uid || member.data()?.role !== 'Owner') {
    return res.status(403).json({ error: { code: 'OWNER_REQUIRED', message: 'Only the verified workspace owner can request workspace deletion.' } });
  }
  if (!workspaceDeletionAuthorized(workspaceData, user.uid, member.data()?.role, req.body?.confirmation)) {
    return res.status(400).json({ error: { code: 'CONFIRMATION_MISMATCH', message: 'Enter the exact workspace name to confirm deletion.' } });
  }
  const requestId = crypto.createHash('sha256').update(`${workspaceId}:${user.uid}`).digest('hex');
  const requestRef = db.doc(`data_deletion_requests/${requestId}`);
  const existing = await requestRef.get();
  if (existing.exists && ['queued', 'processing', 'retrying', 'completed'].includes(String(existing.data()?.status))) {
    return res.status(202).json({ requestId, status: existing.data()?.status });
  }
  await requestRef.set({
    requestId, type: 'workspace', workspaceId, requestedByUid: user.uid,
    requesterUidHash: crypto.createHash('sha256').update(user.uid).digest('hex'),
    status: 'queued', requestedAt: FieldValue.serverTimestamp(), confirmationReceived: true,
  }, { merge: true });
  try {
    await workspaceRef.update({ deletionStatus: 'deletion_requested' });
    await enqueueDeletionTask({ requestId, workspaceId, requestingUid: user.uid });
  } catch {
    await requestRef.set({ status: 'queue_failed', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return res.status(503).json({ error: { code: 'QUEUE_UNAVAILABLE', message: 'Deletion request was saved but could not be queued. Retry later.' }, requestId });
  }
  return res.status(202).json({ requestId, status: 'queued' });
});

app.get('/api/deletion/requests/:requestId', async (req, res) => {
  const bearer = req.header('authorization') || '';
  if (!bearer.startsWith('Bearer ')) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
  let user;
  try { user = await getAuth().verifyIdToken(bearer.slice(7).trim(), true); }
  catch { return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } }); }
  const requestId = req.params.requestId;
  if (!/^[a-f0-9]{64}$/.test(requestId)) return res.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Deletion request ID is invalid.' } });
  const snapshot = await db.doc(`data_deletion_requests/${requestId}`).get();
  const callerHash = crypto.createHash('sha256').update(user.uid).digest('hex');
  if (!snapshot.exists || snapshot.data()?.requesterUidHash !== callerHash) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Deletion request not found.' } });
  const data = snapshot.data() || {};
  return res.json({ requestId, type: data.type, status: data.status, requestedAt: data.requestedAt || null, completedAt: data.completedAt || null });
});

app.post('/api/deletion/account', async (req, res) => {
  const user = await requireRecentVerifiedUser(req, res);
  if (!user) return;
  const memberships = await db.collectionGroup('members').where('uid', '==', user.uid).get();
  const ownedWorkspaces = await db.collection('workspaces').where('ownerId', '==', user.uid).limit(1).get();
  const ownsWorkspace = !ownedWorkspaces.empty || memberships.docs.some((member) => member.data().role === 'Owner');
  if (ownsWorkspace) return res.status(409).json({ error: { code: 'WORKSPACE_OWNERSHIP_REMAINS', message: 'Transfer ownership or complete workspace deletion before deleting this account.' } });
  if (!accountDeletionMayProceed(0, req.body?.confirmation)) {
    return res.status(400).json({ error: { code: 'CONFIRMATION_MISMATCH', message: 'Explicit account deletion confirmation is required.' } });
  }
  const requestId = crypto.createHash('sha256').update(`account:${user.uid}`).digest('hex');
  const requestRef = db.doc(`data_deletion_requests/${requestId}`);
  await requestRef.set({ requestId, type: 'account', requestedByUid: user.uid, requesterUidHash: crypto.createHash('sha256').update(user.uid).digest('hex'), status: 'processing', requestedAt: FieldValue.serverTimestamp() }, { merge: true });
  try {
    for (let offset = 0; offset < memberships.docs.length; offset += 450) {
      const batch = db.batch();
      for (const member of memberships.docs.slice(offset, offset + 450)) batch.delete(member.ref);
      await batch.commit();
    }
    await db.recursiveDelete(db.doc(`users/${user.uid}`));
    await getAuth().deleteUser(user.uid);
    await requestRef.set({ status: 'completed', completedAt: FieldValue.serverTimestamp(), requestedByUid: FieldValue.delete() }, { merge: true });
    return res.status(200).json({ requestId, status: 'completed' });
  } catch {
    await requestRef.set({ status: 'retry_required' }, { merge: true });
    return res.status(503).json({ error: { code: 'DELETION_INCOMPLETE', message: 'Account deletion is incomplete. Contact the service operator with the request ID.' }, requestId });
  }
});

// 2nd-Gen HTTP REST API Gateway (/v1/*)
function deterministicMetaTemplateId(wabaId: string, name: string, language: string): string {
  return `meta_${crypto.createHash('sha256').update(`${wabaId}:${name}:${language}`).digest('hex').slice(0, 28)}`;
}

function templateRecordsFromSnapshot(snapshot: FirebaseFirestore.QuerySnapshot): ExistingTemplateRecord[] {
  return snapshot.docs.map((document) => ({
    id: document.id,
    workspaceId: String(document.get('workspaceId') || document.ref.parent.parent?.id || ''),
    wabaId: typeof document.get('wabaId') === 'string' ? document.get('wabaId') as string : undefined,
    name: String(document.get('name') || ''),
    language: String(document.get('language') || ''),
    source: typeof document.get('source') === 'string' ? document.get('source') as string : undefined,
    providerTemplateId: typeof document.get('providerTemplateId') === 'string' ? document.get('providerTemplateId') as string : null,
  }));
}

async function workspaceHasOnlyWaba(workspaceId: string, wabaId: string): Promise<boolean> {
  const snapshot = await db.collection(`workspaces/${workspaceId}/integrations`).where('provider', '==', 'whatsapp').get();
  const wabas = [...new Set(snapshot.docs
    .map((document) => document.get('wabaId'))
    .filter((value): value is string => typeof value === 'string' && value.length > 0))];
  return wabas.length === 1 && wabas[0] === wabaId;
}

function enqueueTemplateAudit(
  batch: FirebaseFirestore.WriteBatch,
  workspaceId: string,
  actorUid: string,
  action: string,
  summary: string,
  resourceId: string,
): void {
  const id = `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  batch.create(db.doc(`workspaces/${workspaceId}/audit_logs/${id}`), {
    id, workspaceId, actorUid, actorName: actorUid === 'meta_webhook' ? 'Meta' : 'System',
    action, resourceType: 'template', resourceId, summary: summary.slice(0, 300), createdAt: FieldValue.serverTimestamp(),
  });
}

async function reconcileProviderTemplate(
  workspaceId: string,
  wabaId: string,
  actorUid: string,
  item: MetaTemplate,
  existingRecords: ExistingTemplateRecord[],
  existingById: Map<string, FirebaseFirestore.QueryDocumentSnapshot>,
  allowUnscopedDraft = false,
): Promise<{ id: string; values: Record<string, unknown>; duplicateIds: string[] }> {
  const values = normalizeMetaTemplate(item);
  const providerTemplateId = typeof item.id === 'string' ? item.id : '';
  if (!providerTemplateId) throw new Error('Meta template response did not include its template ID.');
  const identity: ProviderTemplateIdentity = {
    workspaceId, wabaId, name: item.name, language: item.language, providerTemplateId, allowUnscopedDraft,
  };
  const deterministicId = deterministicMetaTemplateId(wabaId, item.name, item.language);
  const plan = planTemplateReconciliation(existingRecords, identity, deterministicId);
  if (plan.kind === 'ambiguous') {
    throw Object.assign(new Error('More than one local draft matches this Meta template. Resolve the duplicate records before synchronization.'), {
      code: 'TEMPLATE_RECONCILIATION_AMBIGUOUS', candidateIds: plan.candidateIds,
    });
  }
  const id = plan.canonicalId;
  const duplicateIds: string[] = plan.kind === 'new' ? [] : plan.duplicateIds;
  const matchedDraftId = plan.kind === 'canonical' ? plan.matchedDraftId : undefined;
  const prior = existingById.get(id)?.data() || {};
  const archiveRefs = duplicateIds.map((duplicateId) => ({ id: duplicateId, snapshot: existingById.get(duplicateId) }));
  const batch = db.batch();
  const canonicalRef = db.doc(`workspaces/${workspaceId}/templates/${id}`);
  const reconciledFromIds = [...new Set([
    ...(Array.isArray(prior.reconciledFromIds) ? prior.reconciledFromIds.filter((value): value is string => typeof value === 'string') : []),
    ...duplicateIds,
  ])].slice(-20);
  batch.set(canonicalRef, {
    ...values,
    id,
    workspaceId,
    wabaId,
    source: 'meta',
    providerTemplateId,
    createdBy: typeof prior.createdBy === 'string' ? prior.createdBy : actorUid,
    ...(prior.createdAt !== undefined ? { createdAt: prior.createdAt } : { createdAt: FieldValue.serverTimestamp() }),
    ...(prior.bodyVariableExamples && typeof prior.bodyVariableExamples === 'object' ? { bodyVariableExamples: prior.bodyVariableExamples } : {}),
    reconciledFromIds,
    submissionStatus: FieldValue.delete(),
    submissionStartedAt: FieldValue.delete(),
    submissionError: FieldValue.delete(),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  for (const duplicate of archiveRefs) {
    if (!duplicate.snapshot) continue;
    const archiveId = crypto.createHash('sha256').update(`${workspaceId}:${wabaId}:${item.name}:${item.language}:${providerTemplateId}:${duplicate.id}`).digest('hex');
    batch.set(db.doc(`workspaces/${workspaceId}/template_reconciliation_archives/${archiveId}`), {
      workspaceId, wabaId, templateName: item.name, language: item.language, providerTemplateId,
      originalDocumentId: duplicate.id, canonicalDocumentId: id, originalDocument: duplicate.snapshot.data(),
      archivedAt: FieldValue.serverTimestamp(), reason: 'provider_template_reconciled',
    }, { merge: true });
    batch.delete(duplicate.snapshot.ref);
  }
  if (matchedDraftId || duplicateIds.length) {
    enqueueTemplateAudit(batch, workspaceId, actorUid, 'template.reconciled', `Linked ${item.name} (${item.language}) to its Meta record and preserved the existing template history.`, id);
  }
  await batch.commit();
  existingById.set(id, ({ id, data: () => ({ ...prior, ...values, id, workspaceId, wabaId, source: 'meta', providerTemplateId }) } as unknown) as FirebaseFirestore.QueryDocumentSnapshot);
  for (const duplicate of archiveRefs) {
    existingById.delete(duplicate.id);
  }
  for (let index = existingRecords.length - 1; index >= 0; index -= 1) {
    if (existingRecords[index].id === id || duplicateIds.includes(existingRecords[index].id)) existingRecords.splice(index, 1);
  }
  existingRecords.push({ id, workspaceId, wabaId, name: item.name, language: item.language, source: 'meta', providerTemplateId });
  return { id, values, duplicateIds };
}

app.get('/api/workspaces/:workspaceId/integrations/:integrationId/templates', async (req, res) => {
  const access = await requireWorkspaceDeveloper(req, res, req.params.workspaceId);
  if (!access) return;
  const { workspaceId, integrationId } = req.params;
  const integrationSnap = await db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`).get();
  if (!integrationSnap.exists || integrationSnap.get('provider') !== 'whatsapp' || !integrationSnap.get('wabaId')) {
    return res.status(404).json({ error: { code: 'INTEGRATION_NOT_FOUND', message: 'Connected WhatsApp integration not found.' } });
  }
  const integration = integrationSnap.data()!;
  const token = await getIntegrationToken(workspaceId, integrationId, integration);
  if (!token) return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'This integration has no encrypted customer token.' } });
  const version = String(integration.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');
  try {
    let next: string | null = `https://graph.facebook.com/${version}/${encodeURIComponent(integration.wabaId)}/message_templates?fields=id,name,status,category,language,components,rejected_reason,quality_score&limit=100`;
    const providerTemplates: MetaTemplate[] = [];
    for (let page = 0; next && page < 10; page += 1) {
      const pageResult: { data?: MetaTemplate[]; paging?: { next?: string } } = await metaGraphRequest(next, token);
      providerTemplates.push(...(Array.isArray(pageResult.data) ? pageResult.data : []));
      next = typeof pageResult.paging?.next === 'string' && pageResult.paging.next.startsWith('https://graph.facebook.com/') ? pageResult.paging.next : null;
    }
    const current = await db.collection(`workspaces/${workspaceId}/templates`).get();
    const existingRecords = templateRecordsFromSnapshot(current);
    const existingById = new Map(current.docs.map((document) => [document.id, document]));
    const allowUnscopedDraft = await workspaceHasOnlyWaba(workspaceId, String(integration.wabaId));
    const synced = [];
    for (const item of providerTemplates) {
      const result = await reconcileProviderTemplate(workspaceId, String(integration.wabaId), access.uid, item, existingRecords, existingById, allowUnscopedDraft);
      synced.push({ id: result.id, ...result.values, source: 'meta' });
    }
    return res.json({ data: synced, source: 'meta', synchronizedAt: new Date().toISOString() });
  } catch (error) {
    const safe = sanitizeMetaError(error, [token]);
    logger.warn('Meta template synchronization failed.', { workspaceId, integrationId, category: safe.category, httpStatus: safe.httpStatus, metaCode: safe.metaCode, metaSubcode: safe.metaSubcode });
    const status = safe.httpStatus === 403 ? 403 : safe.httpStatus && safe.httpStatus >= 400 ? safe.httpStatus : 502;
    return res.status(status).json({ error: {
      code: safe.metaCode ? `META_${safe.metaCode}` : safe.category === 'insufficient_permissions' ? 'META_PERMISSION_DENIED' : 'META_API_ERROR',
      message: safe.message,
      diagnostic: { category: safe.category, httpStatus: safe.httpStatus, metaCode: safe.metaCode, metaSubcode: safe.metaSubcode, errorType: safe.errorType },
    } });
  }
});

app.post('/api/workspaces/:workspaceId/integrations/:integrationId/templates', async (req, res) => {
  const access = await requireWorkspaceDeveloper(req, res, req.params.workspaceId);
  if (!access) return;
  const { workspaceId, integrationId } = req.params;
  let draft;
  try { draft = validateTemplateDraft(req.body); }
  catch (error) { return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: error instanceof Error ? error.message : 'Invalid template.' } }); }
  const metaDraft = { ...draft };
  delete (metaDraft as Partial<typeof draft>).bodyVariableExamples;
  const draftId = typeof req.body?.id === 'string' ? req.body.id : '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(draftId)) return res.status(400).json({ error: { code: 'DRAFT_ID_REQUIRED', message: 'Submit a saved local draft so its history can be preserved.' } });
  const integrationSnap = await db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`).get();
  const integration = integrationSnap.data();
  if (!integrationSnap.exists || integration?.provider !== 'whatsapp' || !integration?.wabaId) return res.status(404).json({ error: { code: 'INTEGRATION_NOT_FOUND', message: 'Connected WhatsApp integration not found.' } });
  const token = await getIntegrationToken(workspaceId, integrationId, integration);
  if (!token) return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'This integration has no encrypted customer token.' } });
  const version = String(integration.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');
  const draftRef = db.doc(`workspaces/${workspaceId}/templates/${draftId}`);
  let lockResult: 'locked' | 'already_submitted' = 'locked';
  let alreadySubmittedData: { providerTemplateId: string | null; status: string } | null = null;
  let submissionLockAcquired = false;
  try {
    const transactionResult = await db.runTransaction(async (transaction): Promise<{ state: 'locked' } | { state: 'already_submitted'; data: { providerTemplateId: string | null; status: string } }> => {
      const snapshot = await transaction.get(draftRef);
      if (!snapshot.exists || snapshot.get('workspaceId') !== workspaceId || snapshot.get('name') !== draft.name || snapshot.get('language') !== draft.language) {
        throw Object.assign(new Error('Saved draft does not match the requested template.'), { code: 'DRAFT_NOT_FOUND' });
      }
      if (snapshot.get('source') === 'meta' && snapshot.get('providerTemplateId')) {
        return { state: 'already_submitted', data: {
          providerTemplateId: String(snapshot.get('providerTemplateId')),
          status: String(snapshot.get('status') || 'PENDING'),
        } };
      }
      const startedAt = timestampToMillis(snapshot.get('submissionStartedAt'));
      if (snapshot.get('submissionStatus') === 'submitting' && startedAt !== null && Date.now() - startedAt < 180_000) {
        throw Object.assign(new Error('This draft is already being submitted. Wait for the current request to finish.'), { code: 'SUBMISSION_IN_PROGRESS' });
      }
      if (snapshot.get('source') === 'meta') throw Object.assign(new Error('This Meta template cannot be submitted as a local draft.'), { code: 'DRAFT_NOT_FOUND' });
      transaction.update(draftRef, {
        source: 'local', wabaId: integration.wabaId, submissionStatus: 'submitting',
        submissionStartedAt: FieldValue.serverTimestamp(), submissionError: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp(),
      });
      return { state: 'locked' };
    });
    lockResult = transactionResult.state;
    alreadySubmittedData = transactionResult.state === 'already_submitted' ? transactionResult.data : null;
    submissionLockAcquired = transactionResult.state === 'locked';
    if (lockResult === 'already_submitted') {
      return res.status(200).json({ data: { id: draftId, status: alreadySubmittedData?.status || 'PENDING', providerTemplateId: alreadySubmittedData?.providerTemplateId || null, reconciledExisting: true } });
    }

    // Avoid duplicate provider submissions after a client retry or an earlier timeout.
    const lookup: { data?: MetaTemplate[] } = await metaGraphRequest(
      `https://graph.facebook.com/${version}/${encodeURIComponent(integration.wabaId)}/message_templates?name=${encodeURIComponent(draft.name)}&fields=id,name,status,category,language,components,rejected_reason,quality_score&limit=100`, token,
    );
    const existingProviderTemplate = (lookup.data || []).find((item) => item.name === draft.name && item.language === draft.language);
    let providerTemplate: MetaTemplate;
    let wasCreated = false;
    if (existingProviderTemplate) {
      providerTemplate = existingProviderTemplate;
    } else {
      const response = await metaGraphRequest<{ id?: string; status?: string }>(
        `https://graph.facebook.com/${version}/${encodeURIComponent(integration.wabaId)}/message_templates`, token,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(metaDraft) },
      );
      if (!response.id) throw Object.assign(new Error('Meta accepted the template request without returning a template ID.'), { status: 502, metaCode: 'MISSING_TEMPLATE_ID' });
      providerTemplate = {
        id: response.id, name: draft.name, language: draft.language, category: draft.category,
        status: response.status || 'PENDING', components: metaDraft.components,
      };
      wasCreated = true;
    }
    const existingSnapshot = await db.collection(`workspaces/${workspaceId}/templates`).get();
    const records = templateRecordsFromSnapshot(existingSnapshot);
    const existingById = new Map(existingSnapshot.docs.map((document) => [document.id, document]));
    const reconciled = await reconcileProviderTemplate(workspaceId, integration.wabaId, access.uid, providerTemplate, records, existingById);
    return res.status(wasCreated ? 201 : 200).json({ data: {
      id: reconciled.id, providerTemplateId: providerTemplate.id, status: templateStatusFromProvider(providerTemplate.status),
      reconciledExisting: !wasCreated,
    } });
  } catch (error) {
    const safe = sanitizeMetaError(error, [token]);
    if (submissionLockAcquired) {
      await draftRef.set({
        submissionStatus: 'failed',
        submissionError: safe,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true }).catch(() => undefined);
    }
    const source = error && typeof error === 'object' ? error as Record<string, unknown> : {};
    const code = typeof source.code === 'string' && /^[A-Z0-9_-]{2,60}$/i.test(source.code)
      ? source.code
      : safe.metaCode ? `META_${safe.metaCode}` : 'META_API_ERROR';
    const http = Number(source.status);
    const status = http >= 400 && http <= 599 ? http : source.code === 'DRAFT_NOT_FOUND' ? 404 : source.code === 'SUBMISSION_IN_PROGRESS' ? 409 : 502;
    return res.status(status).json({ error: { code, message: safe.message, diagnostic: {
      category: safe.category, httpStatus: safe.httpStatus, metaCode: safe.metaCode,
      metaSubcode: safe.metaSubcode, errorType: safe.errorType,
    } } });
  }
});

app.patch('/api/workspaces/:workspaceId/integrations/:integrationId/templates/:templateId', async (req, res) => {
  const access = await requireWorkspaceDeveloper(req, res, req.params.workspaceId);
  if (!access) return;
  const { workspaceId, integrationId, templateId } = req.params;
  const templateRef = db.doc(`workspaces/${workspaceId}/templates/${templateId}`);
  const templateSnap = await templateRef.get();
  if (!templateSnap.exists || templateSnap.get('source') !== 'meta' || !templateSnap.get('providerTemplateId')) return res.status(404).json({ error: { code: 'META_TEMPLATE_NOT_FOUND', message: 'A synchronized Meta template is required.' } });
  const integrationSnapshot = await db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`).get();
  const integration = integrationSnapshot.data();
  if (!integrationSnapshot.exists || integration?.provider !== 'whatsapp' || !integration.wabaId || templateSnap.get('wabaId') !== integration.wabaId) return res.status(404).json({ error: { code: 'INTEGRATION_NOT_FOUND', message: 'The WhatsApp integration for this template was not found.' } });
  const token = await getIntegrationToken(workspaceId, integrationId, integration);
  if (!token) return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'Integration credentials unavailable.' } });
  if (templateSnap.get('status') !== 'REJECTED' && templateSnap.get('providerApprovalStatus') !== 'REJECTED') {
    return res.status(409).json({ error: { code: 'TEMPLATE_NOT_REJECTED', message: 'Only a rejected Meta template can be corrected and resubmitted from this view.' } });
  }
  let draft;
  try { draft = validateTemplateDraft({ ...templateSnap.data(), ...req.body }); }
  catch { return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Template update is invalid.' } }); }
  const { bodyVariableExamples, ...metaDraft } = draft;
  const version = String(integration.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');
  try {
    await metaGraphRequest(`https://graph.facebook.com/${version}/${encodeURIComponent(String(templateSnap.get('providerTemplateId')))}?name=${encodeURIComponent(String(templateSnap.get('name')))}&language=${encodeURIComponent(String(templateSnap.get('language')))}`, token,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(metaDraft) });
    await templateRef.update({ ...metaDraft, bodyVariableExamples, bodyText: String(req.body.bodyText || templateSnap.get('bodyText')), status: 'PENDING', providerApprovalStatus: 'PENDING', rejectionReason: null, lastProviderError: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp(), updatedBy: access.uid });
    const auditBatch = db.batch();
    enqueueTemplateAudit(auditBatch, workspaceId, access.uid, 'template.resubmitted', `Submitted corrected template ${templateSnap.get('name')} to Meta for review.`, templateId);
    await auditBatch.commit();
    return res.json({ data: { id: templateId, status: 'PENDING' } });
  } catch (error) {
    const safe = sanitizeMetaError(error, [token]);
    await templateRef.update({ lastProviderError: safe, updatedAt: FieldValue.serverTimestamp() }).catch(() => undefined);
    const status = safe.httpStatus && safe.httpStatus >= 400 && safe.httpStatus <= 599 ? safe.httpStatus : 502;
    return res.status(status).json({ error: { code: safe.metaCode ? `META_${safe.metaCode}` : 'META_API_ERROR', message: safe.message, diagnostic: safe } });
  }
});

app.delete('/api/workspaces/:workspaceId/integrations/:integrationId/templates/:templateId', async (req, res) => {
  const access = await requireWorkspaceDeveloper(req, res, req.params.workspaceId);
  if (!access) return;
  const { workspaceId, integrationId, templateId } = req.params;
  const templateRef = db.doc(`workspaces/${workspaceId}/templates/${templateId}`);
  const template = await templateRef.get();
  if (!template.exists || template.get('source') !== 'meta') return res.status(404).json({ error: { code: 'META_TEMPLATE_NOT_FOUND', message: 'A synchronized Meta template is required.' } });
  if (req.body?.confirmation !== template.get('name')) return res.status(400).json({ error: { code: 'CONFIRMATION_REQUIRED', message: 'Confirm the template name before deleting it from Meta.' } });
  const integrationSnapshot = await db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`).get();
  const integration = integrationSnapshot.data();
  if (!integrationSnapshot.exists || integration?.provider !== 'whatsapp' || !integration.wabaId || template.get('wabaId') !== integration.wabaId) return res.status(404).json({ error: { code: 'INTEGRATION_NOT_FOUND', message: 'The WhatsApp integration for this template was not found.' } });
  const token = await getIntegrationToken(workspaceId, integrationId, integration);
  if (!token) return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'Integration credentials unavailable.' } });
  const version = String(integration.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');
  try {
    const name = encodeURIComponent(String(template.get('name')));
    await metaGraphRequest(`https://graph.facebook.com/${version}/${encodeURIComponent(String(integration.wabaId))}/message_templates?name=${name}`, token, { method: 'DELETE' });
    const matching = await db.collection(`workspaces/${workspaceId}/templates`).where('name', '==', template.get('name')).get();
    const deletable = matching.docs.filter((document) => document.get('source') === 'meta' && document.get('wabaId') === integration.wabaId);
    const batch = db.batch();
    for (const document of deletable) batch.delete(document.ref);
    enqueueTemplateAudit(batch, workspaceId, access.uid, 'template.deleted_from_meta', `Deleted Meta template ${template.get('name')} from the connected WABA.`, templateId);
    await batch.commit();
    return res.status(204).send();
  } catch (error) {
    const safe = sanitizeMetaError(error, [token]);
    logger.warn('Meta template deletion failed.', { workspaceId, integrationId, templateId, category: safe.category, httpStatus: safe.httpStatus, metaCode: safe.metaCode, metaSubcode: safe.metaSubcode });
    const status = safe.httpStatus && safe.httpStatus >= 400 && safe.httpStatus <= 599 ? safe.httpStatus : 502;
    return res.status(status).json({ error: { code: safe.metaCode ? `META_${safe.metaCode}` : 'META_API_ERROR', message: safe.message, diagnostic: { category: safe.category, httpStatus: safe.httpStatus, metaCode: safe.metaCode, metaSubcode: safe.metaSubcode, errorType: safe.errorType } } });
  }
});

app.post('/api/workspaces/:workspaceId/integrations/:integrationId/disconnect', async (req, res) => {
  const workspaceId = req.params.workspaceId;
  const integrationId = req.params.integrationId;
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator']);
  if (!access) return;
  const integrationRef = db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`);
  const credentialRef = db.doc(privateCredentialDocumentPath(workspaceId, integrationId));
  const [integrationSnapshot, credentialSnapshot] = await Promise.all([integrationRef.get(), credentialRef.get()]);
  const integration = integrationSnapshot.data() || {};
  const credential = credentialSnapshot.data() || {};
  if (!integrationSnapshot.exists || integration.provider !== 'whatsapp') return res.status(404).json({ error: { code: 'INTEGRATION_NOT_FOUND', message: 'WhatsApp connection was not found in this workspace.' } });
  if (integrationId === INTERNAL_META_TEST_INTEGRATION_ID || (credential.internalTestAccount === true && credential.usesPlatformTestCredential === true)) {
    return res.status(409).json({ error: { code: 'PLATFORM_TEST_CONNECTION_PROTECTED', message: 'The platform-managed Meta review connection cannot be disconnected from workspace settings.' } });
  }
  if (integration.onboardingMethod !== 'embedded_signup') return res.status(409).json({ error: { code: 'CONNECTION_METHOD_UNSUPPORTED', message: 'This connection must be managed through its original administrator setup.' } });
  if (access.workspace.status !== 'active') return res.status(403).json({ error: { code: 'WORKSPACE_INACTIVE', message: 'Connection changes are unavailable for an inactive workspace.' } });
  const phoneNumberId = String(integration.phoneNumberId || '');
  const wabaId = String(integration.wabaId || '');
  const phoneRef = db.doc(`meta_phone_bindings/${crypto.createHash('sha256').update(phoneNumberId).digest('hex')}`);
  const wabaRef = db.doc(`meta_waba_bindings/${crypto.createHash('sha256').update(wabaId).digest('hex')}`);
  const siblingSnapshot = wabaId ? await db.collection(`workspaces/${workspaceId}/integrations`).where('wabaId', '==', wabaId).get() : null;
  const activeSibling = Boolean(siblingSnapshot?.docs.some((item) => item.id !== integrationId && item.get('provider') === 'whatsapp' && item.get('status') === 'connected'));
  await db.runTransaction(async (transaction) => {
    const [currentIntegration, currentCredential, phoneBinding, wabaBinding] = await Promise.all([
      transaction.get(integrationRef), transaction.get(credentialRef), transaction.get(phoneRef), transaction.get(wabaRef),
    ]);
    if (!currentIntegration.exists || currentIntegration.get('onboardingMethod') !== 'embedded_signup') throw new Error('INTEGRATION_CHANGED');
    transaction.set(integrationRef, { status: 'disconnected', healthStatus: 'disconnected', credentialStatus: 'removed', hasStoredCredentials: false, disconnectedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (currentCredential.exists) transaction.delete(credentialRef);
    if (phoneBinding.exists && phoneBinding.get('workspaceId') === workspaceId && phoneBinding.get('integrationId') === integrationId) transaction.set(phoneRef, { status: 'disconnected', disconnectedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (!activeSibling && wabaBinding.exists && wabaBinding.get('workspaceId') === workspaceId) transaction.set(wabaRef, { status: 'disconnected', disconnectedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
  await db.collection(`workspaces/${workspaceId}/audit_logs`).add({
    workspaceId, actorUid: access.uid, actorName: access.email || 'Workspace administrator', action: 'integration.disconnected',
    resourceType: 'integration', resourceId: integrationId, summary: 'Disconnected the WhatsApp authorization from Konnector. Meta assets and historical messages were retained.', createdAt: FieldValue.serverTimestamp(),
  });
  return res.json({ disconnected: true, providerAssetsDeleted: false, message: 'Konnector removed its stored authorization. This does not delete or deregister Meta business assets.' });
});

app.post('/api/messages/send', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : '';
  const integrationId = typeof body.integrationId === 'string' ? body.integrationId : '';
  const conversationId = typeof body.conversationId === 'string' ? body.conversationId : '';
  const type = typeof body.type === 'string' ? body.type : '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(integrationId) || !/^[A-Za-z0-9_-]{1,128}$/.test(conversationId) ||
      !['text', 'template', 'image'].includes(type)) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'A valid integration, conversation and supported message type are required.' } });
  }
  const access = await requireWorkspaceDeveloper(req, res, workspaceId, ['Owner', 'Administrator', 'Developer', 'Agent']);
  if (!access) return;
  if (access.workspace.status !== 'active') return res.status(403).json({ error: { code: 'WORKSPACE_SUSPENDED', message: 'Messaging is unavailable for this workspace.' } });
  if (!await requireActivePaygBilling(workspaceId, res)) return;
  const [integrationSnapshot, conversationSnapshot] = await Promise.all([
    db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`).get(),
    db.doc(`workspaces/${workspaceId}/conversations/${conversationId}`).get(),
  ]);
  if (!integrationSnapshot.exists || !conversationSnapshot.exists) return res.status(404).json({ error: { code: 'CONVERSATION_OR_INTEGRATION_NOT_FOUND', message: 'Conversation or integration not found in this workspace.' } });
  const integration = integrationSnapshot.data()!;
  const conversation = conversationSnapshot.data()!;
  if (integration.provider !== 'whatsapp' || integration.status !== 'connected' || conversation.integrationId !== integrationId) {
    return res.status(409).json({ error: { code: 'CONNECTION_UNAVAILABLE', message: 'A connected WhatsApp integration for this conversation is required.' } });
  }
  const contactId = String(conversation.contactId || '');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(contactId)) return res.status(409).json({ error: { code: 'CONTACT_UNAVAILABLE', message: 'The conversation contact could not be verified.' } });
  const contactRef = db.doc(`workspaces/${workspaceId}/contacts/${contactId}`);
  const contactSnapshot = await contactRef.get();
  if (!contactSnapshot.exists || contactSnapshot.get('workspaceId') !== workspaceId) return res.status(404).json({ error: { code: 'CONTACT_NOT_FOUND', message: 'The conversation contact was not found.' } });
  const contact = contactSnapshot.data()!;
  let requestedTo: string;
  let contactPhone: string;
  try {
    requestedTo = normalizeE164(body.to);
    contactPhone = normalizeE164(String(contact.phone || ''));
  } catch {
    return res.status(400).json({ error: { code: 'INVALID_RECIPIENT', message: 'The recipient phone number is invalid.' } });
  }
  let conversationPhone = '';
  try { conversationPhone = normalizeE164(String(conversation.contactPhone || '')); }
  catch { return res.status(409).json({ error: { code: 'CONVERSATION_RECIPIENT_INVALID', message: 'The conversation recipient could not be verified.' } }); }
  if (requestedTo !== contactPhone || conversationPhone !== contactPhone) {
    return res.status(403).json({ error: { code: 'RECIPIENT_MISMATCH', message: 'The recipient does not match this workspace conversation.' } });
  }
  const credentialsSnapshot = await db.doc(privateCredentialDocumentPath(workspaceId, integrationId)).get();
  const credentials = credentialsSnapshot.data() || {};
  if (!credentialsSnapshot.exists || credentials.wabaId !== integration.wabaId || credentials.phoneNumberId !== integration.phoneNumberId ||
      (credentials.internalTestAccount === true
        ? credentials.usesPlatformTestCredential !== true
        : typeof credentials.customerBusinessTokenEncrypted !== 'string')) {
    return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'This WhatsApp connection has no valid server-side credential.' } });
  }
  if (credentials.internalTestAccount === true) {
    const allowed = Array.isArray(credentials.allowedTestRecipients) ? credentials.allowedTestRecipients : [];
    if (!allowed.includes(requestedTo)) return res.status(403).json({ error: { code: 'TEST_RECIPIENT_NOT_AUTHORIZED', message: 'This recipient is not in the internal test allowlist.' } });
  }
  let accessToken = '';
  try { accessToken = await getIntegrationToken(workspaceId, integrationId, integration); }
  catch { return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'The encrypted WhatsApp credential cannot be accessed.' } }); }
  if (!accessToken) return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'The server-side WhatsApp credential is unavailable.' } });

  const withinServiceWindow = isCustomerServiceWindowActive(conversation.customerServiceWindowExpiresAt);
  const hasConsent = hasCurrentWhatsAppConsent(contact);
  const inboundServiceReply = type === 'text' && withinServiceWindow && timestampToMillis(conversation.lastInboundAt) !== null && contact.optInStatus !== 'opted_out';
  if (!hasConsent && !inboundServiceReply) {
    return res.status(422).json({ error: { code: 'CONSENT_REQUIRED', message: 'Recorded WhatsApp consent is required, except for a reply to a customer-initiated conversation within the active service window.' } });
  }
  if (type !== 'template' && !withinServiceWindow) {
    return res.status(422).json({ error: { code: 'WINDOW_EXPIRED_TEMPLATE_REQUIRED', message: 'Free-form replies require an active 24-hour customer service window.' } });
  }

  const graphVersion = String(integration.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');
  const recipient = requestedTo.slice(1);
  let providerPayload: Record<string, unknown>;
  let messageText = '';
  let templateName: string | undefined;
  if (type === 'text') {
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 4096) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Text message content is required.' } });
    messageText = text;
    providerPayload = { messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient, type: 'text', text: { preview_url: false, body: text } };
  } else if (type === 'template') {
    const name = typeof body.templateName === 'string' ? body.templateName : '';
    const language = typeof body.templateLanguage === 'string' ? body.templateLanguage : 'en_US';
    const params = Array.isArray(body.templateParams) ? body.templateParams : [];
    if (!/^[a-z0-9_]{2,128}$/.test(name) || !/^[a-z]{2,3}_[A-Z]{2}$/.test(language) || params.length > 20 ||
        params.some((item) => typeof item !== 'string' || item.length > 256)) {
      return res.status(400).json({ error: { code: 'TEMPLATE_PARAMETERS_INVALID', message: 'Template name, language or parameters are invalid.' } });
    }
    const templateSnapshot = await db.collection(`workspaces/${workspaceId}/templates`).where('name', '==', name).where('language', '==', language).limit(2).get();
    const approved = templateSnapshot.docs.filter((item) => item.get('source') === 'meta' && item.get('wabaId') === integration.wabaId && item.get('status') === 'APPROVED' && item.get('providerApprovalStatus') === 'APPROVED');
    if (approved.length !== 1) return res.status(422).json({ error: { code: 'APPROVED_TEMPLATE_REQUIRED', message: 'Synchronize a unique Meta-approved template before sending.' } });
    const template = approved[0].data();
    const parameterCount = (String(template.bodyText || '').match(/\{\{\d+\}\}/g) || []).length;
    if (parameterCount !== params.length) return res.status(400).json({ error: { code: 'TEMPLATE_PARAMETERS_INVALID', message: 'Template parameter count does not match the synchronized Meta template.' } });
    templateName = name;
    messageText = String(template.bodyText || '').replace(/\{\{(\d+)\}\}/g, (_placeholder: string, index: string) => String(params[Number(index) - 1] || ''));
    providerPayload = {
      messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient, type: 'template',
      template: {
        name,
        language: { code: language },
        ...(params.length ? { components: [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) }] } : {}),
      },
    };
  } else {
    const mediaUrl = typeof body.mediaUrl === 'string' ? body.mediaUrl : '';
    let parsedUrl: URL;
    try { parsedUrl = new URL(mediaUrl); } catch { return res.status(400).json({ error: { code: 'MEDIA_URL_INVALID', message: 'An HTTPS image URL is required.' } }); }
    if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password || parsedUrl.hostname === 'localhost' || mediaUrl.length > 1000) {
      return res.status(400).json({ error: { code: 'MEDIA_URL_INVALID', message: 'An HTTPS image URL is required.' } });
    }
    const caption = typeof body.text === 'string' ? body.text.slice(0, 1024) : '';
    messageText = caption || '[Image]';
    providerPayload = { messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient, type: 'image', image: { link: mediaUrl, ...(caption ? { caption } : {}) } };
  }

  let metaResponse: globalThis.Response;
  let metaResult: Record<string, unknown>;
  try {
    metaResponse = await fetch(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(String(integration.phoneNumberId))}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(providerPayload),
    });
    metaResult = await metaResponse.json().catch(() => ({})) as Record<string, unknown>;
  } catch {
    const error = Object.assign(new Error('Graph API unavailable'), { status: 503, metaCode: 'NETWORK_ERROR' });
    if (credentials.internalTestAccount === true) await recordInternalMetaError('message_send', error);
    return res.status(502).json({ error: { code: 'META_API_UNAVAILABLE', message: 'Meta could not be reached. No message delivery was confirmed.' } });
  }
  if (!metaResponse.ok) {
    const errorData = metaResult.error && typeof metaResult.error === 'object' ? metaResult.error as Record<string, unknown> : {};
    const error = Object.assign(new Error('Meta rejected message'), { status: metaResponse.status, metaCode: errorData.code });
    if (credentials.internalTestAccount === true) await recordInternalMetaError('message_send', error);
    return res.status(metaResponse.status === 403 ? 403 : 502).json({ error: { code: 'META_API_ERROR', message: 'Meta rejected the message. Check the authorized recipient, template approval, messaging window, and granted permissions.' } });
  }
  const providerMessages = Array.isArray(metaResult.messages) ? metaResult.messages : [];
  const firstMessage = providerMessages[0] && typeof providerMessages[0] === 'object' ? providerMessages[0] as Record<string, unknown> : {};
  const providerMessageId = typeof firstMessage.id === 'string' ? firstMessage.id : '';
  if (!providerMessageId) return res.status(502).json({ error: { code: 'META_RESPONSE_INCOMPLETE', message: 'Meta did not return a message identifier; delivery is unconfirmed.' } });

  const messageId = crypto.randomBytes(16).toString('hex');
  const timestamp = FieldValue.serverTimestamp();
  const messageRecord = {
    id: messageId, workspaceId, integrationId, conversationId, direction: 'outbound', type,
    text: type === 'template' ? `[${templateName}] ${messageText}` : messageText,
    ...(templateName ? { templateName } : {}),
    status: 'sent', providerMessageId, isSimulated: false, senderUid: access.uid, createdAt: timestamp,
  };
  const batch = db.batch();
  const auditId = crypto.randomBytes(12).toString('hex');
  batch.create(db.doc(`workspaces/${workspaceId}/messages/${messageId}`), messageRecord);
  batch.set(db.doc(`workspaces/${workspaceId}/conversations/${conversationId}/messages/${messageId}`), messageRecord);
  batch.set(db.doc(`workspaces/${workspaceId}/conversations/${conversationId}`), {
    lastMessagePreview: messageRecord.text.slice(0, 120), lastMessageAt: timestamp, updatedAt: timestamp,
  }, { merge: true });
  batch.set(db.doc(`workspaces/${workspaceId}/audit_logs/${auditId}`), {
    id: auditId, workspaceId, actorUid: access.uid,
    actorName: 'Konnector operator', action: 'message.sent', resourceType: 'message', resourceId: messageId,
    summary: `Sent a WhatsApp ${type} message`, createdAt: timestamp,
  });
  await batch.commit();
  if (credentials.internalTestAccount === true) await updateInternalMetaTestDiagnostics(workspaceId, integrationId, {
    lastSuccessfulOutgoingMessageAt: new Date().toISOString(), lastOutgoingMessageStatus: 'sent', lastOutgoingProviderMessageId: providerMessageId,
  });
  return res.status(200).json({ success: true, messageId, providerMessageId, isSimulated: false, source: 'meta', status: 'sent' });
});

app.post('/api/messages/simulate-inbound', async (req, res) => {
  const user = await requirePlatformAdmin(req, res);
  if (!user) return;
  const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  const resources = await loadInternalMetaTestResources();
  if (!resources || !resources.integrationSnapshot.exists) return res.status(409).json({ error: { code: 'TEST_ACCOUNT_NOT_CONFIGURED', message: 'The internal Meta test account is not configured.' } });
  const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : '';
  const integrationId = typeof body.integrationId === 'string' ? body.integrationId : '';
  const conversationId = typeof body.conversationId === 'string' ? body.conversationId : '';
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  let from = '';
  try { from = normalizeE164(body.from); } catch { return res.status(400).json({ error: { code: 'INVALID_RECIPIENT', message: 'Authorized recipient number is invalid.' } }); }
  if (workspaceId !== resources.workspaceId || integrationId !== resources.integrationId || !/^[A-Za-z0-9_-]{1,128}$/.test(conversationId) || !text || text.length > 4096) {
    return res.status(400).json({ error: { code: 'INVALID_SIMULATION', message: 'Simulation must target the dedicated internal review workspace and conversation.' } });
  }
  const credentials = resources.credentialsSnapshot.data() || {};
  const allowed = Array.isArray(credentials.allowedTestRecipients) ? credentials.allowedTestRecipients : [];
  if (credentials.internalTestAccount !== true || !allowed.includes(from)) return res.status(403).json({ error: { code: 'TEST_RECIPIENT_NOT_AUTHORIZED', message: 'This number is not in the internal test allowlist.' } });
  const conversationRef = db.doc(`workspaces/${workspaceId}/conversations/${conversationId}`);
  const conversationSnapshot = await conversationRef.get();
  if (!conversationSnapshot.exists || conversationSnapshot.get('integrationId') !== integrationId || conversationSnapshot.get('contactPhone') !== from) {
    return res.status(404).json({ error: { code: 'CONVERSATION_NOT_FOUND', message: 'The internal test conversation was not found.' } });
  }
  const messageId = `sim_${crypto.randomBytes(16).toString('hex')}`;
  const providerMessageId = `wamid.sim_${crypto.randomBytes(8).toString('hex')}`;
  const timestamp = new Date();
  const expiresAt = new Date(timestamp.getTime() + 24 * 60 * 60 * 1000);
  const messageRecord = {
    id: messageId, workspaceId, integrationId, conversationId, direction: 'inbound', type: 'text', text,
    from, status: 'delivered', providerMessageId, isSimulated: true, createdAt: timestamp,
  };
  const contactId = String(conversationSnapshot.get('contactId') || '');
  const batch = db.batch();
  batch.set(db.doc(`workspaces/${workspaceId}/messages/${messageId}`), messageRecord);
  batch.set(conversationRef.collection('messages').doc(messageId), messageRecord);
  batch.set(conversationRef, {
    lastMessagePreview: text.slice(0, 120), lastMessageAt: timestamp,
    lastInboundAt: timestamp, customerServiceWindowExpiresAt: expiresAt,
    unreadCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  if (contactId) batch.set(db.doc(`workspaces/${workspaceId}/contacts/${contactId}`), { updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await batch.commit();
  return res.json({ simulated: true, source: 'simulation', messageId, providerMessageId, customerServiceWindowExpiresAt: expiresAt.toISOString() });
});

app.post('/api/workspaces/:workspaceId/contacts/:contactId/consent', async (req, res) => {
  const access = await requireWorkspaceDeveloper(req, res, req.params.workspaceId, ['Owner', 'Administrator', 'Developer', 'Agent']);
  if (!access) return;
  const { workspaceId, contactId } = req.params;
  const { status, source, purpose, evidenceReference, withdrawalReason } = req.body || {};
  if (!['opted_in', 'opted_out', 'pending'].includes(status) || typeof source !== 'string' || source.trim().length < 2 || source.length > 80 ||
      typeof purpose !== 'string' || purpose.trim().length < 2 || purpose.length > 160 ||
      (status === 'opted_in' && (typeof evidenceReference !== 'string' || evidenceReference.trim().length < 2 || evidenceReference.length > 500)) ||
      (status === 'opted_out' && typeof withdrawalReason !== 'string')) {
    return res.status(400).json({ error: { code: 'CONSENT_RECORD_INVALID', message: 'Consent source, purpose, and a genuine evidence reference are required. Withdrawals require a reason.' } });
  }
  const contactRef = db.doc(`workspaces/${workspaceId}/contacts/${contactId}`);
  const eventRef = contactRef.collection('consent_history').doc();
  try {
    await db.runTransaction(async (transaction) => {
      const contact = await transaction.get(contactRef);
      if (!contact.exists) throw new Error('CONTACT_NOT_FOUND');
      const timestamp = FieldValue.serverTimestamp();
      const event = {
        status, source: source.trim(), purpose: purpose.trim(), operatorUid: access.uid,
        ...(status === 'opted_in' ? { evidenceReference: evidenceReference.trim() } : {}),
        ...(status === 'opted_out' ? { withdrawalReason: String(withdrawalReason).trim().slice(0, 500), withdrawnAt: timestamp } : {}),
        createdAt: timestamp,
      };
      transaction.create(eventRef, event);
      transaction.update(contactRef, {
        optInStatus: status,
        consentStatus: status,
        consentAt: timestamp,
        consentSource: source.trim(),
        consentPurpose: purpose.trim(),
        consentEvidenceReference: status === 'opted_in' ? evidenceReference.trim() : FieldValue.delete(),
        consentRecordedByUid: access.uid,
        consentWithdrawnAt: status === 'opted_out' ? timestamp : FieldValue.delete(),
        consentWithdrawalReason: status === 'opted_out' ? String(withdrawalReason).trim().slice(0, 500) : FieldValue.delete(),
        updatedAt: timestamp,
      });
    });
    return res.status(201).json({ data: { id: eventRef.id, status } });
  } catch (error) {
    return res.status((error as Error).message === 'CONTACT_NOT_FOUND' ? 404 : 500).json({ error: { code: 'CONSENT_WRITE_FAILED', message: 'The consent record could not be saved.' } });
  }
});

app.put('/api/workspaces/:workspaceId/integrations/:integrationId/media/:fileId', express.raw({ type: 'application/octet-stream', limit: '10mb' }), async (req, res) => {
  const access = await requireWorkspaceDeveloper(req, res, req.params.workspaceId);
  if (!access) return;
  const { workspaceId, integrationId, fileId } = req.params;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(fileId) || !Buffer.isBuffer(req.body)) return res.status(400).json({ error: { code: 'INVALID_UPLOAD', message: 'A generated file ID and binary body are required.' } });
  let mimeType: string;
  let mediaType: ReturnType<typeof messageTypeForMime>;
  try {
    mimeType = validateWhatsAppMedia(String(req.header('x-media-content-type') || ''), req.body.length);
    mediaType = messageTypeForMime(mimeType);
  } catch (error) { return res.status(400).json({ error: { code: 'UNSUPPORTED_MEDIA', message: error instanceof Error ? error.message : 'Media invalid.' } }); }
  const integrationSnap = await db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`).get();
  const integration = integrationSnap.data();
  if (!integrationSnap.exists || integration?.provider !== 'whatsapp' || integration.status !== 'connected' || !integration.phoneNumberId) return res.status(404).json({ error: { code: 'INTEGRATION_NOT_FOUND', message: 'Connected WhatsApp integration not found.' } });
  const token = await getIntegrationToken(workspaceId, integrationId, integration);
  if (!token) return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'Integration credentials unavailable.' } });
  const bucket = getStorage().bucket();
  const objectPath = `workspaces/${workspaceId}/media/${fileId}`;
  const file = bucket.file(objectPath);
  try {
    await file.save(req.body, { resumable: false, validation: 'crc32c', metadata: { contentType: mimeType, metadata: { workspaceId, integrationId, fileId } } });
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    const mediaBytes = new Uint8Array(req.body.length);
    mediaBytes.set(req.body);
    form.append('file', new Blob([mediaBytes.buffer], { type: mimeType }), `${fileId}.${mimeType.split('/')[1].replace(/[^a-z0-9]/gi, '')}`);
    const version = String(integration.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');
    const response = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(integration.phoneNumberId)}/media`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    const result = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok || typeof result.id !== 'string') {
      await file.delete({ ignoreNotFound: true });
      return res.status(response.status === 403 ? 403 : 502).json({ error: { code: 'META_MEDIA_UPLOAD_FAILED', message: 'Meta rejected this media upload. Check account permissions and media requirements.' } });
    }
    await db.doc(`workspaces/${workspaceId}/media/${fileId}`).create({
      id: fileId, workspaceId, integrationId, type: mediaType, mimeType, size: req.body.length,
      storagePath: objectPath, providerMediaId: result.id, uploadedBy: access.uid,
      createdAt: FieldValue.serverTimestamp(),
    });
    return res.status(201).json({ data: { id: fileId, type: mediaType, mimeType, size: req.body.length, providerMediaId: result.id } });
  } catch {
    await file.delete({ ignoreNotFound: true }).catch(() => undefined);
    return res.status(502).json({ error: { code: 'MEDIA_UPLOAD_FAILED', message: 'Media could not be safely stored and registered.' } });
  }
});

app.get('/api/workspaces/:workspaceId/media/:fileId', async (req, res) => {
  const access = await requireWorkspaceDeveloper(req, res, req.params.workspaceId, ['Owner', 'Administrator', 'Developer', 'Agent']);
  if (!access) return;
  const { workspaceId, fileId } = req.params;
  const mediaSnap = await db.doc(`workspaces/${workspaceId}/media/${fileId}`).get();
  if (!mediaSnap.exists || mediaSnap.get('workspaceId') !== workspaceId || mediaSnap.get('storagePath') !== `workspaces/${workspaceId}/media/${fileId}`) return res.status(404).json({ error: { code: 'MEDIA_NOT_FOUND', message: 'Media not found.' } });
  const mediaType = String(mediaSnap.get('mimeType') || 'application/octet-stream');
  res.set({ 'Content-Type': mediaType, 'Content-Disposition': 'attachment', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  try {
    getStorage().bucket().file(String(mediaSnap.get('storagePath'))).createReadStream().on('error', () => {
      if (!res.headersSent) res.status(404).end();
      else res.end();
    }).pipe(res);
  } catch { return res.status(404).json({ error: { code: 'MEDIA_NOT_FOUND', message: 'Media not found.' } }); }
});

app.get('/api/workspaces/:workspaceId/messages/:messageId/media', async (req, res) => {
  const access = await requireWorkspaceDeveloper(req, res, req.params.workspaceId, ['Owner', 'Administrator', 'Developer', 'Agent']);
  if (!access) return;
  const { workspaceId, messageId } = req.params;
  const messageRef = db.doc(`workspaces/${workspaceId}/messages/${messageId}`);
  const messageSnap = await messageRef.get();
  if (!messageSnap.exists || messageSnap.get('workspaceId') !== workspaceId || !['image', 'audio', 'video', 'document'].includes(String(messageSnap.get('type')))) {
    return res.status(404).json({ error: { code: 'MEDIA_NOT_FOUND', message: 'Message media not found.' } });
  }
  const integrationId = String(messageSnap.get('integrationId') || '');
  const integration = (await db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`).get()).data();
  const metaMediaId = String(messageSnap.get('mediaId') || '');
  if (!integration || !integration.phoneNumberId || !/^\d{1,128}$/.test(metaMediaId)) return res.status(404).json({ error: { code: 'MEDIA_NOT_FOUND', message: 'Message media is unavailable.' } });
  let storagePath = String(messageSnap.get('mediaStoragePath') || '');
  let mimeType = String(messageSnap.get('mediaMimeType') || 'application/octet-stream');
  let fileName = String(messageSnap.get('mediaFileName') || 'whatsapp-media');
  try {
    if (!storagePath || !storagePath.startsWith(`workspaces/${workspaceId}/media/`)) {
      const token = await getIntegrationToken(workspaceId, integrationId, integration);
      if (!token) return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'Integration credentials unavailable.' } });
      const graphVersion = String(integration.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');
      const mediaInfo = await metaGraphRequest<{ url?: string; mime_type?: string; file_size?: number; filename?: string }>(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(metaMediaId)}?fields=url,mime_type,file_size,filename`, token);
      const mediaUrl = new URL(String(mediaInfo.url || ''));
      const allowedHost = mediaUrl.protocol === 'https:' && /(^|\.)(facebook\.com|fbcdn\.net|fbsbx\.com)$/.test(mediaUrl.hostname);
      if (!allowedHost) return res.status(502).json({ error: { code: 'META_MEDIA_URL_INVALID', message: 'Meta returned an unsupported media location.' } });
      mimeType = validateWhatsAppMedia(String(mediaInfo.mime_type || ''), Number(mediaInfo.file_size || 0));
      const mediaResponse = await fetch(mediaUrl, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error' });
      if (!mediaResponse.ok) return res.status(502).json({ error: { code: 'META_MEDIA_DOWNLOAD_FAILED', message: 'Meta media download failed.' } });
      const bytes = new Uint8Array(await mediaResponse.arrayBuffer());
      validateWhatsAppMedia(mimeType, bytes.length);
      const fileId = crypto.randomBytes(18).toString('base64url');
      storagePath = `workspaces/${workspaceId}/media/${fileId}`;
      fileName = typeof mediaInfo.filename === 'string' ? mediaInfo.filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 128) : 'whatsapp-media';
      await getStorage().bucket().file(storagePath).save(bytes, { resumable: false, metadata: { contentType: mimeType, metadata: { workspaceId, integrationId, fileId, source: 'whatsapp_inbound' } } });
      await db.doc(`workspaces/${workspaceId}/media/${fileId}`).create({
        id: fileId, workspaceId, integrationId, source: 'whatsapp_inbound', type: messageSnap.get('type'),
        mimeType, size: bytes.length, storagePath, providerMediaId: metaMediaId,
        createdAt: FieldValue.serverTimestamp(),
      });
      await messageRef.update({ mediaStoragePath: storagePath, mediaMimeType: mimeType, mediaFileName: fileName });
      const conversationId = String(messageSnap.get('conversationId') || '');
      if (conversationId) await db.doc(`workspaces/${workspaceId}/conversations/${conversationId}/messages/${messageId}`)
        .update({ mediaStoragePath: storagePath, mediaMimeType: mimeType, mediaFileName: fileName }).catch(() => undefined);
    }
    res.set({ 'Content-Type': mimeType, 'Content-Disposition': `attachment; filename="${fileName}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return getStorage().bucket().file(storagePath).createReadStream().on('error', () => {
      if (!res.headersSent) res.status(404).end(); else res.end();
    }).pipe(res);
  } catch {
    return res.status(502).json({ error: { code: 'MEDIA_DOWNLOAD_FAILED', message: 'Media could not be safely downloaded and stored.' } });
  }
});

app.get('/v1/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    runtime: 'firebase-cloud-functions-v2',
    graphApiVersion: process.env.META_GRAPH_API_VERSION || 'v22.0',
    timestamp: new Date().toISOString(),
  });
});

app.post('/v1/messages', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer kn_')) {
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Valid Konnector API key required.' } });
  }
  const keyHash = hashApiKey(authHeader.slice(7).trim());
  const keySnap = await db.collectionGroup('private_api_keys').where('keyHash', '==', keyHash).limit(1).get();
  if (keySnap.empty) {
    return res.status(401).json({ error: { code: 'INVALID_API_KEY', message: 'API key not found.' } });
  }
  const keyDoc = keySnap.docs[0].data();
  if (keyDoc.status !== 'active') {
    return res.status(403).json({ error: { code: 'API_KEY_REVOKED', message: 'API key is not active.' } });
  }
  if (!Array.isArray(keyDoc.scopes) || !keyDoc.scopes.includes('messages:write')) {
    return res.status(403).json({ error: { code: 'INSUFFICIENT_SCOPE', message: 'API key lacks messages:write scope.' } });
  }
  if (typeof keyDoc.expiresAt === 'string' && Number.isFinite(Date.parse(keyDoc.expiresAt)) && Date.parse(keyDoc.expiresAt) <= Date.now()) {
    return res.status(403).json({ error: { code: 'API_KEY_EXPIRED', message: 'API key has expired.' } });
  }

  const workspaceId = String(keyDoc.workspaceId);
  const workspaceRef = db.doc(`workspaces/${workspaceId}`);
  const workspaceSnapshot = await workspaceRef.get();
  if (!workspaceSnapshot.exists || workspaceSnapshot.data()?.deletionStatus === 'deletion_requested') {
    return res.status(409).json({ error: { code: 'WORKSPACE_DELETION_IN_PROGRESS', message: 'Messaging is disabled while workspace deletion is in progress.' } });
  }
  if (!await requireActivePaygBilling(workspaceId, res)) return;
  const ratePlan = workspaceSnapshot.get('apiRateLimitPlan');
  const quotas = rateLimitsForPlan(ratePlan);
  const quota = await consumeApiQuota(db, {
    workspaceId,
    keyId: keySnap.docs[0].id,
    endpoint: 'messages.send',
    plan: ratePlan,
    limits: { ...quotas, endpointPerMinute: Math.min(quotas.endpointPerMinute, 20) },
  });
  res.set('X-RateLimit-Remaining', String(quota.remaining));
  if (!quota.allowed) {
    res.set('Retry-After', String(quota.retryAfterSeconds));
    return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Request rate limit exceeded. Retry after the supplied interval.' } });
  }
  const { integrationId, to, type, content } = req.body || {};
  if (typeof integrationId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(integrationId) ||
      typeof to !== 'string' || !/^[+\d ()-]{7,24}$/.test(to) ||
      !['text', 'template', 'image', 'video', 'audio', 'document'].includes(type) || !content || typeof content !== 'object') {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'integrationId, to, and type are required.' } });
  }
  const recipientDigits = to.replace(/\D/g, '');
  if (recipientDigits.length < 7 || recipientDigits.length > 15 ||
      (type === 'text' && (typeof content.text !== 'string' || content.text.length < 1 || content.text.length > 4096)) ||
      (['image', 'video', 'audio', 'document'].includes(type) && (typeof content.mediaId !== 'string' || !/^\d{1,128}$/.test(content.mediaId) || (content.caption !== undefined && (typeof content.caption !== 'string' || content.caption.length > 1024)))) ||
      (type === 'template' && (typeof content.templateName !== 'string' || !/^[a-z0-9_]{2,128}$/.test(content.templateName) ||
        (content.templateParams !== undefined && (!Array.isArray(content.templateParams) || content.templateParams.length > 20 ||
          content.templateParams.some((value: unknown) => typeof value !== 'string' || value.length > 256)))))) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Recipient or message content is invalid.' } });
  }

  const intDoc = await db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`).get();
  if (!intDoc.exists) {
    return res.status(404).json({ error: { code: 'INTEGRATION_NOT_FOUND', message: 'Integration not found in workspace.' } });
  }

  const integration = intDoc.data()!;
  const contacts = await db.collection(`workspaces/${workspaceId}/contacts`).where('phone', '==', `+${recipientDigits}`).limit(2).get();
  const contactData = contacts.size === 1 ? contacts.docs[0].data() : null;
  if (!contactData || !hasCurrentWhatsAppConsent(contactData)) {
    return res.status(422).json({ error: { code: 'CONSENT_REQUIRED', message: 'A unique workspace contact with recorded opt-in is required.' } });
  }
  const conversations = await db.collection(`workspaces/${workspaceId}/conversations`)
    .where('contactId', '==', contacts.docs[0].id).limit(2).get();
  if (conversations.size > 1) {
    return res.status(409).json({ error: { code: 'CONVERSATION_AMBIGUOUS', message: 'Conversation routing is ambiguous for this contact.' } });
  }
  const conversation = conversations.empty ? null : conversations.docs[0].data();
  if (conversation && conversation.integrationId !== integrationId) {
    return res.status(409).json({ error: { code: 'CONVERSATION_INTEGRATION_MISMATCH', message: 'This contact already has a chat assigned to another WhatsApp connection.' } });
  }
  if (type === 'text' || ['image', 'video', 'audio', 'document'].includes(type)) {
    if (!isCustomerServiceWindowActive(conversation?.customerServiceWindowExpiresAt)) {
      return res.status(422).json({ error: { code: 'WINDOW_EXPIRED_TEMPLATE_REQUIRED', message: 'Free-form messages require an active 24-hour customer service window.' } });
    }
  } else {
    const templates = await db.collection(`workspaces/${workspaceId}/templates`)
      .where('name', '==', content.templateName).where('language', '==', content.templateLanguage || 'en_US').limit(2).get();
    const approved = templates.docs.filter((item) => item.data().wabaId === integration.wabaId && item.data().status === 'APPROVED' &&
      item.data().providerApprovalStatus === 'APPROVED' && typeof item.data().providerTemplateId === 'string');
    if (approved.length !== 1) {
      return res.status(422).json({ error: { code: 'APPROVED_TEMPLATE_REQUIRED', message: 'A unique Meta-approved template synced from Meta is required.' } });
    }
    const parameterCount = (String(approved[0].data().bodyText || '').match(/\{\{\d+\}\}/g) || []).length;
    if (parameterCount !== (content.templateParams || []).length) {
      return res.status(400).json({ error: { code: 'TEMPLATE_PARAMETERS_INVALID', message: 'Template parameter count does not match the approved template.' } });
    }
  }
  if (['image', 'video', 'audio', 'document'].includes(type)) {
    const mediaQuery = await db.collection(`workspaces/${workspaceId}/media`).where('providerMediaId', '==', content.mediaId).where('integrationId', '==', integrationId).limit(1).get();
    if (mediaQuery.empty || mediaQuery.docs[0].get('workspaceId') !== workspaceId || mediaQuery.docs[0].get('type') !== type) {
      return res.status(422).json({ error: { code: 'MEDIA_NOT_FOUND', message: 'Upload media to this workspace integration before sending.' } });
    }
  }
  const privateCredentialSnap = await db.doc(privateCredentialDocumentPath(workspaceId, integrationId)).get();
  const privateCredential = privateCredentialSnap.data();
  if (!privateCredentialSnap.exists || privateCredential?.wabaId !== integration.wabaId || privateCredential?.phoneNumberId !== integration.phoneNumberId ||
      (privateCredential?.internalTestAccount === true
        ? privateCredential?.usesPlatformTestCredential !== true
        : typeof privateCredential?.customerBusinessTokenEncrypted !== 'string')) {
    return res.status(422).json({ error: { code: 'CREDENTIAL_LINK_MISMATCH', message: 'Stored integration credentials do not match this workspace connection.' } });
  }
  if (privateCredential?.internalTestAccount === true) {
    const allowed = Array.isArray(privateCredential.allowedTestRecipients) ? privateCredential.allowedTestRecipients : [];
    if (!allowed.includes(`+${recipientDigits}`)) return res.status(403).json({ error: { code: 'TEST_RECIPIENT_NOT_AUTHORIZED', message: 'This recipient is not in the internal test allowlist.' } });
  }
  let accessToken = '';
  try { accessToken = await getIntegrationToken(workspaceId, integrationId, integration); }
  catch { return res.status(503).json({ error: { code: 'CREDENTIALS_UNAVAILABLE', message: 'The server-side WhatsApp credential is unavailable.' } }); }
  const graphVersion = String(integration.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');

  if (!accessToken || !integration.phoneNumberId) {
    return res.status(422).json({ error: { code: 'MISSING_CREDENTIALS', message: 'Secret Manager credentials not linked.' } });
  }

  const metaRes = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(integration.phoneNumberId)}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: recipientDigits,
        type,
        ...(type === 'text' ? { text: { body: content?.text || '' } } : {}),
        ...(type === 'template'
          ? { template: {
              name: content?.templateName,
              language: { code: content?.templateLanguage || 'en_US' },
              ...((content?.templateParams?.length || 0) > 0 ? { components: [{
                type: 'body',
                parameters: content.templateParams.map((value: string) => ({ type: 'text', text: value })),
              }] } : {}),
            } }
          : {}),
        ...(['image', 'video', 'audio', 'document'].includes(type)
          ? { [type]: { id: content.mediaId, ...(content.caption ? { caption: content.caption } : {}) } }
          : {}),
      }),
    }
  );
  const metaJson = (await metaRes.json()) as Record<string, unknown>;
  if (!metaRes.ok) {
    return res.status(502).json({ error: { code: 'META_API_ERROR', message: 'Meta Graph API rejected message.' } });
  }

  const providerMessages = Array.isArray(metaJson.messages) ? metaJson.messages : [];
  const providerMessageId = providerMessages[0] && typeof providerMessages[0] === 'object'
    ? String((providerMessages[0] as Record<string, unknown>).id || '')
    : '';
  if (!providerMessageId) return res.status(502).json({ error: { code: 'META_RESPONSE_INCOMPLETE', message: 'Meta did not return a message identifier; delivery is unconfirmed.' } });
  const conversationId = conversations.empty
    ? `conv_${crypto.createHash('sha256').update(`${integrationId}:${contacts.docs[0].id}`).digest('hex').slice(0, 32)}`
    : conversations.docs[0].id;
  const messageId = crypto.randomBytes(16).toString('hex');
  const messageText = type === 'template'
    ? `[${String(content.templateName)}] ${String(content.templateParams?.join(' ') || '')}`.trim()
    : typeof content.text === 'string' ? content.text : `[${type}]`;
  const timestamp = FieldValue.serverTimestamp();
  const messageRecord = {
    id: messageId, workspaceId, integrationId, conversationId, direction: 'outbound', type,
    text: messageText, ...(type === 'template' ? { templateName: String(content.templateName) } : {}),
    status: 'sent', providerMessageId, isSimulated: false, senderUid: 'api_key', createdAt: timestamp,
  };
  const batch = db.batch();
  const conversationRef = db.doc(`workspaces/${workspaceId}/conversations/${conversationId}`);
  batch.create(db.doc(`workspaces/${workspaceId}/messages/${messageId}`), messageRecord);
  batch.set(conversationRef.collection('messages').doc(messageId), messageRecord);
  batch.set(conversationRef, {
    id: conversationId, workspaceId, integrationId, contactId: contacts.docs[0].id,
    contactName: String(contactData.name || `+${recipientDigits}`), contactPhone: `+${recipientDigits}`,
    channel: 'whatsapp', status: 'open', unreadCount: 0, tags: [],
    lastMessagePreview: messageText.slice(0, 120), lastMessageAt: timestamp,
    ...(!conversation ? { createdAt: timestamp } : {}), updatedAt: timestamp,
  }, { merge: true });
  batch.set(db.doc(`workspaces/${workspaceId}/audit_logs/${crypto.randomBytes(12).toString('hex')}`), {
    workspaceId, actorUid: 'api_key', actorName: keyDoc.name || 'REST API', action: 'api.message.sent',
    resourceType: 'message', resourceId: messageId, summary: `Sent a WhatsApp ${type} message`, createdAt: timestamp,
  });
  await batch.commit();

  return res.status(202).json({ data: metaJson });
});

// The JavaScript SDK flow has a separate, server-bound session contract. It remains opt-in
// until Meta approval and the redirect contract have been confirmed by the app operator.
function embeddedSignupServerGatesOpen(): boolean {
  return process.env.META_JS_ES_ENABLED === 'true' && process.env.META_INTERNAL_ES_ENABLED === 'true' && process.env.FEATURE_EMBEDDED_SIGNUP === 'true' && /^\d{5,32}$/.test(META_APP_ID) && /^\d{5,32}$/.test(process.env.META_EMBEDDED_SIGNUP_V4_CONFIG_ID || '');
}

function embeddedSignupSessionCredentialRef(stateHash: string) {
  return db.doc(`meta_js_signup_sessions/${stateHash}/private/credentials`);
}

function embeddedSignupActiveSessionRef(uid: string, workspaceId: string) {
  const key = crypto.createHash('sha256').update(`${uid}:${workspaceId}`).digest('hex');
  return db.doc(`meta_js_signup_active/${key}`);
}

function activeReservationExpiresAt(value: unknown): number {
  if (value && typeof value === 'object' && typeof (value as { toMillis?: unknown }).toMillis === 'function') return (value as { toMillis: () => number }).toMillis();
  if (value instanceof Date) return value.getTime();
  return 0;
}

async function expireEmbeddedSignupSession(stateHash: string, uid: string, workspaceId: string): Promise<void> {
  const sessionRef = db.doc(`meta_js_signup_sessions/${stateHash}`);
  await db.runTransaction(async (transaction) => {
    const session = await transaction.get(sessionRef);
    if (!session.exists || session.get('userUid') !== uid || session.get('workspaceId') !== workspaceId ||
        activeReservationExpiresAt(session.get('expiresAt')) > Date.now() || ['connected', 'cancelled', 'authorization_expired'].includes(String(session.get('status')))) return;
    const data = session.data() || {};
    const wabaId = String(data.wabaId || '');
    const phoneNumberId = String(data.selectedPhoneNumberId || '');
    const integrationId = wabaId && phoneNumberId ? `meta_${crypto.createHash('sha256').update(`${wabaId}:${phoneNumberId}`).digest('hex').slice(0, 32)}` : '';
    const pointerRef = embeddedSignupActiveSessionRef(uid, workspaceId);
    const credentialRef = embeddedSignupSessionCredentialRef(stateHash);
    const wabaRef = wabaId ? db.doc(`meta_waba_bindings/${crypto.createHash('sha256').update(wabaId).digest('hex')}`) : null;
    const phoneRef = phoneNumberId ? db.doc(`meta_phone_bindings/${crypto.createHash('sha256').update(phoneNumberId).digest('hex')}`) : null;
    const integrationRef = integrationId ? db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`) : null;
    const [pointer, credential, waba, phone, integration] = await Promise.all([
      transaction.get(pointerRef), transaction.get(credentialRef),
      wabaRef ? transaction.get(wabaRef) : Promise.resolve(null),
      phoneRef ? transaction.get(phoneRef) : Promise.resolve(null),
      integrationRef ? transaction.get(integrationRef) : Promise.resolve(null),
    ]);
    transaction.delete(credentialRef);
    if (pointer.exists && pointer.get('stateHash') === stateHash) transaction.delete(pointerRef);
    if (wabaRef && waba?.exists && waba.get('status') === 'reserved' && waba.get('stateHash') === stateHash) transaction.delete(wabaRef);
    if (phoneRef && phone?.exists && phone.get('status') === 'reserved' && phone.get('stateHash') === stateHash) transaction.delete(phoneRef);
    if (integrationRef && integration?.exists && integration.get('onboardingMethod') === 'embedded_signup' && integration.get('status') !== 'connected' && integration.get('createdBy') === uid && integration.get('hasStoredCredentials') !== true) transaction.delete(integrationRef);
    transaction.update(sessionRef, { status: 'authorization_expired', stage: 'expired', action: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
  });
}

async function verifySignupBearer(req: Request, res: Response): Promise<DecodedIdToken | null> {
  const bearer = req.header('authorization') || '';
  if (!bearer.startsWith('Bearer ')) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
    return null;
  }
  try {
    const user = await getAuth().verifyIdToken(bearer.slice(7).trim(), true);
    if (user.email_verified !== true) {
      res.status(403).json({ error: { code: 'EMAIL_NOT_VERIFIED', message: 'A verified Konnector account is required.' } });
      return null;
    }
    return user;
  } catch {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
    return null;
  }
}

async function embeddedSignupGrantIsActive(uid: string, workspaceId: string): Promise<boolean> {
  const snapshot = await db.doc(`${EMBEDDED_SIGNUP_ACCESS_COLLECTION}/${embeddedSignupAccessId(uid, workspaceId)}`).get();
  return snapshot.exists && snapshot.get('active') === true && snapshot.get('uid') === uid && snapshot.get('workspaceId') === workspaceId;
}

async function embeddedSignupSessionIsAuthorized(session: FirebaseFirestore.DocumentData, uid: string): Promise<boolean> {
  const workspaceId = String(session.workspaceId || '');
  if (!workspaceId || session.userUid !== uid || !embeddedSignupServerGatesOpen()) return false;
  const [workspace, member, grant, config] = await Promise.all([
    db.doc(`workspaces/${workspaceId}`).get(),
    db.doc(`workspaces/${workspaceId}/members/${uid}`).get(),
    embeddedSignupGrantIsActive(uid, workspaceId),
    db.doc('platform_config/global').get(),
  ]);
  return workspace.exists && isEmbeddedSignupTestWorkspace(workspace.data() || {}) &&
    member.exists && ['Owner', 'Administrator', 'Developer'].includes(String(member.get('role'))) &&
    grant && normalizeEmbeddedSignupMode(config.get('metaEmbeddedSignupMode')) === 'internal_testing';
}

async function getSignupPhoneStatus(graphVersion: string, phoneNumberId: string, token: string): Promise<Record<string, unknown>> {
  const url = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(phoneNumberId)}?fields=id,status,code_verification_status,platform_type,is_on_biz_app,display_phone_number,verified_name,quality_rating`;
  return metaGraphRequest<Record<string, unknown>>(url, token);
}

function embeddedErrorCategory(error: unknown): { code: string; message: string } {
  const metaCode = error && typeof error === 'object' ? Number((error as Record<string, unknown>).metaCode) : 0;
  const status = error && typeof error === 'object' ? Number((error as Record<string, unknown>).status) : 0;
  if (metaCode === 190 || status === 401) return { code: 'AUTHORIZATION_EXPIRED', message: 'Meta authorization expired or was revoked. Reconnect this workspace.' };
  if (metaCode === 10 || metaCode === 200 || status === 403) return { code: 'PERMISSION_REQUIRED', message: 'Meta did not grant the permissions needed for WhatsApp setup.' };
  if (metaCode === 100 || status === 404) return { code: 'ASSET_VALIDATION_FAILED', message: 'Meta could not validate the selected business assets.' };
  return { code: 'META_SETUP_FAILED', message: 'Meta setup could not be verified. Review the sanitized Admin diagnostics and retry.' };
}

async function readMetaEmbeddedWebhookReadiness(appId: string, graphVersion: string): Promise<{
  ready: boolean; coexistenceReady: boolean; status: string; callbackMatches: boolean; requiredFields: Record<string, boolean>; coexistenceFields: Record<string, boolean>;
}> {
  const appSecret = await getRuntimeSecret('META_APP_SECRET');
  if (!appSecret || !/^\d{5,32}$/.test(appId)) return { ready: false, coexistenceReady: false, status: 'credentials_unavailable', callbackMatches: false, requiredFields: {}, coexistenceFields: {} };
  const subscriptions = await metaGraphRequest<{ data?: Array<Record<string, unknown>> }>(
    `https://graph.facebook.com/${graphVersion}/${appId}/subscriptions`, `${appId}|${appSecret}`,
  );
  const wa = (subscriptions.data || []).find((item) => item.object === 'whatsapp_business_account');
  const fieldItems = Array.isArray(wa?.fields) ? wa.fields as Array<Record<string, unknown>> : [];
  const fieldNames = fieldItems.map((item) => String(item.name || '')).filter(Boolean);
  const callbackUrl = typeof wa?.callback_url === 'string' ? wa.callback_url : '';
  const callbackMatches = callbackUrl === 'https://bakayise-konnector.web.app/api/webhooks/meta';
  const requiredFields = Object.fromEntries(['messages', 'message_template_status_update', 'account_update'].map((field) => [field, fieldNames.includes(field)]));
  const coexistenceFields = Object.fromEntries(['history', 'smb_app_state_sync', 'smb_message_echoes'].map((field) => [field, fieldNames.includes(field)]));
  const ready = Boolean(wa) && callbackMatches && Object.values(requiredFields).every(Boolean);
  const coexistenceReady = ready && Object.values(coexistenceFields).every(Boolean);
  return { ready, coexistenceReady, status: !wa ? 'whatsapp_subscription_missing' : ready ? coexistenceReady ? 'ready' : 'coexistence_fields_missing' : 'whatsapp_configuration_incomplete', callbackMatches, requiredFields, coexistenceFields };
}

async function finishEmbeddedSignup(
  stateHash: string,
  session: FirebaseFirestore.DocumentData,
  phoneNumberId: string,
  accessToken: string,
  user: DecodedIdToken,
): Promise<{ status: string; integrationId?: string; action?: string; phoneNumberId?: string; message: string }> {
  const workspaceId = String(session.workspaceId || '');
  const wabaId = String(session.wabaId || '');
  const connectionMethod: EmbeddedSignupConnectionMethod = session.connectionMethod === 'whatsapp_business_app_coexistence'
    ? 'whatsapp_business_app_coexistence' : 'standard_cloud_api';
  const appId = META_APP_ID;
  const graphVersion = embeddedSignupGraphVersion(session.graphApiVersion || process.env.META_JS_ES_GRAPH_API_VERSION);
  const sessionRef = db.doc(`meta_js_signup_sessions/${stateHash}`);
  const phoneNumbers = Array.isArray(session.phoneOptions) ? session.phoneOptions as Array<Record<string, unknown>> : [];
  const phone = phoneNumbers.find((item) => item.id === phoneNumberId);
  if (!phone || !/^\d{1,64}$/.test(phoneNumberId)) throw Object.assign(new Error('Selected number was not part of the server-validated WABA.'), { metaCode: 'PHONE_NUMBER_NOT_IN_WABA', stage: 'asset_validation' });
  const [workspace, member, currentGrant, platformConfig] = await Promise.all([
    db.doc(`workspaces/${workspaceId}`).get(),
    db.doc(`workspaces/${workspaceId}/members/${user.uid}`).get(),
    embeddedSignupGrantIsActive(user.uid, workspaceId),
    db.doc('platform_config/global').get(),
  ]);
  if (!embeddedSignupServerGatesOpen() || normalizeEmbeddedSignupMode(platformConfig.get('metaEmbeddedSignupMode')) !== 'internal_testing' || !workspace.exists || !isEmbeddedSignupTestWorkspace(workspace.data() || {}) || !member.exists || !['Owner', 'Administrator', 'Developer'].includes(String(member.get('role'))) || !currentGrant) {
    throw Object.assign(new Error('Internal signup access was revoked or workspace eligibility changed.'), { code: 'SESSION_ACCESS_REVOKED', stage: 'authorization' });
  }

  await sessionRef.update({ status: connectionMethod === 'whatsapp_business_app_coexistence' ? 'processing' : 'registering_number', stage: connectionMethod === 'whatsapp_business_app_coexistence' ? 'coexistence_validation' : 'number_registration', selectedPhoneNumberId: phoneNumberId, updatedAt: FieldValue.serverTimestamp() });
  const phoneState = await getSignupPhoneStatus(graphVersion, phoneNumberId, accessToken);
  if (phoneState.id !== phoneNumberId) throw Object.assign(new Error('Meta did not return the selected phone number.'), { metaCode: 'PHONE_ID_MISMATCH', stage: 'asset_validation' });
  if (connectionMethod === 'whatsapp_business_app_coexistence' && !isMetaCoexistencePhoneReady(phoneState)) {
    await sessionRef.update({ status: 'action_required', stage: 'coexistence_validation', action: 'coexistence_validation_required', errorCategory: 'COEXISTENCE_PHONE_NOT_CONFIRMED', updatedAt: FieldValue.serverTimestamp() });
    return { status: 'action_required', action: 'coexistence_validation_required', message: 'Meta has not confirmed that this number is active in both the WhatsApp Business app and Cloud API. Konnector will not register, migrate, or disconnect the number.', phoneNumberId };
  }
  const phoneAction = connectionMethod === 'standard_cloud_api' ? metaPhoneRegistrationAction(phoneState, Boolean(session.registrationRequestedAt)) : 'ready';
  if (phoneAction !== 'ready') {
    if (phoneAction === 'register_number' || phoneAction === 'registration_pending') {
      const pending = phoneAction === 'registration_pending';
      const action = phoneAction;
      await sessionRef.update({ status: pending ? 'registering_number' : 'action_required', stage: 'number_registration', action, errorCategory: pending ? 'REGISTRATION_PENDING' : 'NUMBER_REGISTRATION_REQUIRED', updatedAt: FieldValue.serverTimestamp() });
      return { status: pending ? 'registering_number' : 'action_required', action, message: pending
        ? 'Meta accepted the registration request but has not confirmed completion yet. Check the number status again shortly.'
        : 'Meta requires this verified number to be registered. Only continue if it is not currently used by a production WhatsApp setup.', phoneNumberId };
    }
    await sessionRef.update({ status: 'action_required', stage: 'number_registration', action: 'number_verification_required', errorCategory: 'NUMBER_NOT_READY', updatedAt: FieldValue.serverTimestamp() });
    return { status: 'action_required', action: 'number_verification_required', message: 'Meta has not confirmed this phone number is verified and ready. Complete verification in Meta, then retry setup. Konnector will not migrate or deregister an existing number.', phoneNumberId };
  }
  const verifiedPhone = phoneState;
  const appWebhook = await readMetaEmbeddedWebhookReadiness(appId, graphVersion);
  if (!appWebhook.ready || (connectionMethod === 'whatsapp_business_app_coexistence' && !appWebhook.coexistenceReady)) throw Object.assign(new Error('The Konnector Meta app webhook callback or required WhatsApp fields are not configured.'), { code: 'APP_WEBHOOK_CONFIGURATION_INCOMPLETE', stage: 'app_webhook_configuration' });

  const integrationId = `meta_${crypto.createHash('sha256').update(`${wabaId}:${phoneNumberId}`).digest('hex').slice(0, 32)}`;
  const integrationRef = db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`);
  const workspacePrivateRef = db.doc(privateCredentialDocumentPath(workspaceId, integrationId));
  const phoneBindingRef = db.doc(`meta_phone_bindings/${crypto.createHash('sha256').update(phoneNumberId).digest('hex')}`);
  const wabaBindingRef = db.doc(`meta_waba_bindings/${crypto.createHash('sha256').update(wabaId).digest('hex')}`);
  const existingPhoneIntegrations = await db.collectionGroup('integrations').where('phoneNumberId', '==', phoneNumberId).get();
  const samePathPhoneIntegration = existingPhoneIntegrations.docs.find((item) => item.ref.path === integrationRef.path && item.get('status') !== 'disconnected');
  if (samePathPhoneIntegration && samePathPhoneIntegration.get('onboardingMethod') !== 'embedded_signup') {
    throw Object.assign(new Error('This phone number is already configured through the separate manual connection method.'), { code: 'PHONE_ALREADY_CONNECTED_MANUALLY', stage: 'asset_validation' });
  }
  if (existingPhoneIntegrations.docs.some((item) => item.ref.path !== integrationRef.path && item.get('status') !== 'disconnected')) {
    throw Object.assign(new Error('Phone number is already actively connected to another workspace.'), { code: 'PHONE_ALREADY_BOUND', stage: 'asset_validation' });
  }
  const existingWabaIntegrations = await db.collectionGroup('integrations').where('wabaId', '==', wabaId).get();
  if (existingWabaIntegrations.docs.some((item) => item.ref.parent.parent?.id !== workspaceId && item.get('status') !== 'disconnected')) {
    throw Object.assign(new Error('WhatsApp Business Account is already routed to another workspace.'), { code: 'WABA_ALREADY_BOUND', stage: 'asset_validation' });
  }
  await db.runTransaction(async (transaction) => {
    const [phoneBinding, wabaBinding, currentIntegration] = await Promise.all([transaction.get(phoneBindingRef), transaction.get(wabaBindingRef), transaction.get(integrationRef)]);
    const currentPhone = phoneBinding.data() || {};
    const currentWaba = wabaBinding.data() || {};
    const phoneExpiry = activeReservationExpiresAt(currentPhone.expiresAt);
    const wabaExpiry = activeReservationExpiresAt(currentWaba.expiresAt);
    const phoneConflict = phoneBinding.exists && metaPhoneBindingConflicts({ ...currentPhone, expiresAt: phoneExpiry }, { workspaceId, integrationId, stateHash });
    const wabaConflict = wabaBinding.exists && metaWabaBindingConflicts({ ...currentWaba, expiresAt: wabaExpiry }, workspaceId);
    const unexpiredWabaReservation = currentWaba.status === 'reserved' && wabaExpiry > Date.now();
    if (phoneConflict || wabaConflict) {
      throw Object.assign(new Error('Meta account is already bound to another workspace.'), { code: 'META_ASSET_ALREADY_BOUND', stage: 'asset_validation' });
    }
    const now = FieldValue.serverTimestamp();
    const phoneAlreadyActive = phoneBinding.exists && isActiveMetaPhoneBindingFor(currentPhone, workspaceId, integrationId);
    const wabaAlreadyActiveInWorkspace = wabaBinding.exists && currentWaba.status === 'active' && currentWaba.workspaceId === workspaceId;
    const preserveExistingConnection = currentIntegration.exists && shouldPreserveExistingEmbeddedIntegration(currentIntegration.data() || {});
    if (!phoneAlreadyActive) transaction.set(phoneBindingRef, { phoneNumberId, workspaceId, integrationId, stateHash, status: 'reserved', expiresAt: session.expiresAt, updatedAt: now }, { merge: true });
    if (!wabaAlreadyActiveInWorkspace && (!unexpiredWabaReservation || currentWaba.workspaceId !== workspaceId || currentWaba.stateHash === stateHash)) {
      transaction.set(wabaBindingRef, { wabaId, workspaceId, stateHash, status: 'reserved', expiresAt: session.expiresAt, updatedAt: now }, { merge: true });
    }
    if (!preserveExistingConnection) transaction.set(integrationRef, {
      id: integrationId, workspaceId, provider: 'whatsapp', label: String(phone.verified_name || phone.display_phone_number || `WhatsApp ${phoneNumberId}`).slice(0, 120),
      onboardingMethod: 'embedded_signup', connectionMethod, mode: 'test', status: 'configuring_webhooks', wabaId, phoneNumberId,
      displayPhoneNumber: String(phone.display_phone_number || ''), metaAppId: appId, graphApiVersion: graphVersion,
      ...(connectionMethod === 'whatsapp_business_app_coexistence' ? { coexistenceStatus: 'validating', coexistenceContactsSyncStatus: 'not_requested', coexistenceHistorySyncStatus: 'not_requested' } : {}),
      hasStoredCredentials: false, healthStatus: 'pending', internalTestAccount: true, assetValidationStatus: 'verified',
      createdBy: user.uid, updatedAt: now,
    }, { merge: true });
  });

  await sessionRef.update({ status: 'configuring_webhooks', stage: 'waba_subscription', updatedAt: FieldValue.serverTimestamp() });
  const subscriptionUrl = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(wabaId)}/subscribed_apps`;
  const isAppSubscribed = (result: { data?: unknown[] }) => (result.data || []).some((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const item = entry as Record<string, unknown>;
    const appData = item.whatsapp_business_api_data && typeof item.whatsapp_business_api_data === 'object' ? item.whatsapp_business_api_data as Record<string, unknown> : {};
    return item.id === appId || appData.id === appId;
  });
  const before = await metaGraphRequest<{ data?: unknown[] }>(subscriptionUrl, accessToken);
  if (!isAppSubscribed(before)) await metaGraphRequest(subscriptionUrl, accessToken, { method: 'POST' });
  const after = await metaGraphRequest<{ data?: unknown[] }>(subscriptionUrl, accessToken);
  if (!isAppSubscribed(after)) throw Object.assign(new Error('Meta did not confirm the Konnector app subscription.'), { code: 'WABA_SUBSCRIPTION_UNCONFIRMED', stage: 'waba_subscription' });

  await sessionRef.update({ stage: 'template_sync', updatedAt: FieldValue.serverTimestamp() });
  let next: string | null = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(wabaId)}/message_templates?fields=id,name,status,category,language,components,rejected_reason,quality_score&limit=100`;
  const providerTemplates: MetaTemplate[] = [];
  for (let page = 0; next && page < 10; page += 1) {
    const pageResult: { data?: MetaTemplate[]; paging?: { next?: string } } = await metaGraphRequest(next, accessToken);
    providerTemplates.push(...(Array.isArray(pageResult.data) ? pageResult.data : []));
    const nextPage = pageResult.paging?.next;
    next = typeof nextPage === 'string' && nextPage.startsWith('https://graph.facebook.com/') ? nextPage : null;
    if (page === 9 && next) throw Object.assign(new Error('Meta returned too many template pages to synchronize safely.'), { code: 'TEMPLATE_PAGINATION_LIMIT', stage: 'template_sync' });
  }
  const templatesRef = db.collection(`workspaces/${workspaceId}/templates`);
  const existingTemplates = await templatesRef.get();
  const records = templateRecordsFromSnapshot(existingTemplates);
  const byId = new Map(existingTemplates.docs.map((item) => [item.id, item]));
  const allowUnscopedDraft = await workspaceHasOnlyWaba(workspaceId, wabaId);
  for (const item of providerTemplates) await reconcileProviderTemplate(workspaceId, wabaId, user.uid, item, records, byId, allowUnscopedDraft);

  const masterCredential = await embeddedSignupSessionCredentialRef(stateHash).get();
  const encryptedToken = typeof masterCredential.get('customerBusinessTokenEncrypted') === 'string' ? masterCredential.get('customerBusinessTokenEncrypted') as string : '';
  if (!encryptedToken) throw Object.assign(new Error('The encrypted session credential is missing.'), { code: 'SESSION_CREDENTIAL_MISSING', stage: 'credential_persistence' });
  const testResources = await loadInternalMetaTestResources();
  const allowedRecipients = Array.isArray(testResources?.config.authorizedRecipients) ? testResources.config.authorizedRecipients.filter((value: unknown): value is string => typeof value === 'string') : [];
  const timestamp = FieldValue.serverTimestamp();
  const privateRef = db.doc(privateCredentialDocumentPath(workspaceId, integrationId));
  await db.runTransaction(async (transaction) => {
    const [existingIntegration, currentPhoneBinding, currentWabaBinding] = await Promise.all([
      transaction.get(integrationRef), transaction.get(phoneBindingRef), transaction.get(wabaBindingRef),
    ]);
    const phoneBindingData = currentPhoneBinding.data() || {};
    const wabaBindingData = currentWabaBinding.data() || {};
    const phoneReservationStillOwned = (phoneBindingData.status === 'reserved' && phoneBindingData.stateHash === stateHash && phoneBindingData.workspaceId === workspaceId) ||
      isActiveMetaPhoneBindingFor(phoneBindingData, workspaceId, integrationId);
    const wabaAvailable = !currentWabaBinding.exists || wabaBindingData.workspaceId === workspaceId || wabaBindingData.status === 'disconnected' ||
      (wabaBindingData.status === 'reserved' && activeReservationExpiresAt(wabaBindingData.expiresAt) <= Date.now());
    if (!phoneReservationStillOwned || !wabaAvailable) throw Object.assign(new Error('Meta asset reservation changed while setup was running.'), { code: 'META_ASSET_RESERVATION_LOST', stage: 'asset_validation' });
    transaction.set(privateRef, {
      provider: 'whatsapp', internalTestAccount: true, usesPlatformTestCredential: false, allowedTestRecipients: allowedRecipients,
      wabaId, phoneNumberId,
      customerBusinessTokenEncrypted: encryptedToken, tokenEncryptionVersion: 'v1',
      credentialsExpiresAt: session.tokenExpiresAt || null,
      phoneNumberMetadata: verifiedPhone, createdAt: existingIntegration.exists ? existingIntegration.get('createdAt') || timestamp : timestamp, updatedAt: timestamp,
    }, { merge: true });
    transaction.set(integrationRef, {
      id: integrationId, workspaceId, provider: 'whatsapp', label: String(verifiedPhone.verified_name || verifiedPhone.display_phone_number || `WhatsApp ${phoneNumberId}`).slice(0, 120),
      onboardingMethod: 'embedded_signup', connectionMethod, mode: 'test', status: 'connected', wabaId, phoneNumberId,
      displayPhoneNumber: String(verifiedPhone.display_phone_number || ''), metaAppId: appId, graphApiVersion: graphVersion,
      ...(connectionMethod === 'whatsapp_business_app_coexistence' ? {
        coexistenceStatus: 'active',
        coexistenceContactsSyncStatus: existingIntegration.get('coexistenceContactsSyncStatus') || 'not_requested',
        coexistenceHistorySyncStatus: existingIntegration.get('coexistenceHistorySyncStatus') || 'not_requested',
      } : {}),
      hasStoredCredentials: true, healthStatus: 'healthy', internalTestAccount: true,
      assetValidationStatus: 'verified', credentialStatus: 'valid', credentialsExpiresAt: session.tokenExpiresAt || null,
      webhookSubscriptionStatus: 'verified', templateSyncStatus: 'succeeded', templateCount: providerTemplates.length,
      createdBy: user.uid, createdAt: existingIntegration.exists ? existingIntegration.get('createdAt') || timestamp : timestamp, updatedAt: timestamp,
    }, { merge: true });
    transaction.set(phoneBindingRef, { phoneNumberId, workspaceId, integrationId, status: 'active', updatedAt: timestamp }, { merge: true });
    transaction.set(wabaBindingRef, { wabaId, workspaceId, status: 'active', updatedAt: timestamp }, { merge: true });
    transaction.update(sessionRef, { status: 'connected', stage: 'complete', completedAt: timestamp, integrationId, updatedAt: timestamp, errorCategory: FieldValue.delete(), action: FieldValue.delete() });
    transaction.delete(embeddedSignupSessionCredentialRef(stateHash));
    transaction.delete(embeddedSignupActiveSessionRef(String(session.userUid), workspaceId));
  });
  await db.collection(`workspaces/${workspaceId}/audit_logs`).add({
    workspaceId, actorUid: user.uid, actorName: String(user.name || user.email || 'Workspace administrator').slice(0, 120),
    action: 'integration.embedded_signup.connected', resourceType: 'integration', resourceId: integrationId,
    summary: `Connected WhatsApp ${connectionMethod === 'whatsapp_business_app_coexistence' ? 'Business App coexistence' : 'Cloud API'} to ${String(workspace.get('name') || workspaceId).slice(0, 100)} using internal Meta test mode.`, createdAt: FieldValue.serverTimestamp(),
  });
  return { status: 'connected', integrationId, message: connectionMethod === 'whatsapp_business_app_coexistence'
    ? 'WhatsApp Business App and Konnector are connected. The mobile app remains available; optional contact and history synchronization can be requested below.'
    : 'WhatsApp was connected and validated for this internal test workspace.' };
}

async function finishEmbeddedSignupResponse(res: Response, stateHash: string, session: FirebaseFirestore.DocumentData, user: DecodedIdToken, phoneNumberId: string) {
  const credentialRef = embeddedSignupSessionCredentialRef(stateHash);
  const credentialSnapshot = await credentialRef.get();
  const masterKey = await getRuntimeSecret('KONNECTOR_MASTER_KEY');
  const encrypted = credentialSnapshot.get('customerBusinessTokenEncrypted');
  if (!masterKey || typeof encrypted !== 'string') return res.status(503).json({ error: { code: 'CREDENTIAL_UNAVAILABLE', message: 'The temporary encrypted Meta credential is unavailable. Start a new signup session.' } });
  const accessToken = decryptCustomerToken(encrypted, masterKey);
  const requestId = crypto.randomUUID();
  try {
    const result = await finishEmbeddedSignup(stateHash, session, phoneNumberId, accessToken, user);
    return res.status(result.status === 'connected' ? 200 : 202).json({ data: result });
  } catch (error) {
    const safe = sanitizeMetaError(error, [accessToken]);
    const category = embeddedErrorCategory(error);
    const stage = error && typeof error === 'object' && typeof (error as Record<string, unknown>).stage === 'string' ? String((error as Record<string, unknown>).stage) : 'setup';
    await db.doc(`meta_js_signup_sessions/${stateHash}`).set({ status: 'action_required', stage, action: 'retry_setup', errorCategory: safe.category || category.code, lastHttpStatus: safe.httpStatus ?? null, lastMetaCode: safe.metaCode ?? null, lastMetaSubcode: safe.metaSubcode ?? null, lastRequestId: requestId, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    logger.warn('Meta Embedded Signup setup step did not complete.', { correlationId: requestId, workspaceId: session.workspaceId, userUid: user.uid, stage, category: safe.category || category.code, httpStatus: safe.httpStatus, metaCode: safe.metaCode, metaSubcode: safe.metaSubcode });
    return res.status(502).json({ error: { code: category.code, message: category.message, correlationId: requestId } });
  }
}

app.get('/api/meta/embedded-signup/availability', async (req, res) => {
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId : '';
  const access = await requireWorkspaceDeveloper(req, res, workspaceId);
  if (!access) return;
  const modeSnapshot = await db.doc('platform_config/global').get();
  const mode = normalizeEmbeddedSignupMode(modeSnapshot.get('metaEmbeddedSignupMode'));
  const eligibleWorkspace = isEmbeddedSignupTestWorkspace(access.workspace);
  const allowlisted = eligibleWorkspace && await embeddedSignupGrantIsActive(access.uid, workspaceId);
  const appId = META_APP_ID;
  const configId = process.env.META_EMBEDDED_SIGNUP_V4_CONFIG_ID || '';
  const ready = embeddedSignupServerGatesOpen() && mode === 'internal_testing' && eligibleWorkspace && allowlisted && /^\d{5,32}$/.test(appId) && /^\d{5,32}$/.test(configId) && Boolean(await getRuntimeSecret('META_APP_SECRET')) && Boolean(await getRuntimeSecret('KONNECTOR_MASTER_KEY'));
  return res.json({ available: ready, mode: ready ? 'internal_testing' : 'disabled', appId: ready ? appId : null, configId: ready ? configId : null, graphApiVersion: embeddedSignupGraphVersion(process.env.META_JS_ES_GRAPH_API_VERSION), reason: ready ? null : mode === 'production' ? 'Production onboarding is gated pending Meta approval.' : 'An administrator must enable internal test mode and grant this user access to an eligible test workspace and a configured v4 Facebook Login for Business ID.' });
});

app.get('/api/meta/embedded-signup/sessions/current', async (req, res) => {
  const user = await verifySignupBearer(req, res);
  if (!user) return;
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId : '';
  const access = await requireWorkspaceDeveloper(req, res, workspaceId);
  if (!access) return;
  if (!isEmbeddedSignupTestWorkspace(access.workspace) || !await embeddedSignupGrantIsActive(user.uid, workspaceId)) return res.status(403).json({ error: { code: 'EMBEDDED_SIGNUP_NOT_AUTHORIZED', message: 'Internal signup is not enabled for this user and workspace.' } });
  const pointerRef = embeddedSignupActiveSessionRef(user.uid, workspaceId);
  const pointer = await pointerRef.get();
  const stateHash = typeof pointer.get('stateHash') === 'string' ? pointer.get('stateHash') as string : '';
  if (!/^[a-f0-9]{64}$/.test(stateHash)) return res.json({ data: null });
  const sessionRef = db.doc(`meta_js_signup_sessions/${stateHash}`);
  const snapshot = await sessionRef.get();
  if (!snapshot.exists || snapshot.get('userUid') !== user.uid || snapshot.get('workspaceId') !== workspaceId) {
    await pointerRef.delete();
    return res.json({ data: null });
  }
  const data = snapshot.data() || {};
  if (activeReservationExpiresAt(data.expiresAt) <= Date.now()) {
    await expireEmbeddedSignupSession(stateHash, user.uid, workspaceId);
    return res.json({ data: null });
  }
  if (!['awaiting_authorization', 'processing', 'awaiting_phone_selection', 'action_required', 'registering_number', 'configuring_webhooks'].includes(String(data.status))) {
    await pointerRef.delete();
    return res.json({ data: null });
  }
  const credential = await embeddedSignupSessionCredentialRef(snapshot.id).get();
  const masterKey = await getRuntimeSecret('KONNECTOR_MASTER_KEY');
  const encryptedState = credential.get('signupStateEncrypted');
  if (!masterKey || typeof encryptedState !== 'string') return res.status(409).json({ error: { code: 'SIGNUP_SESSION_STATE_UNAVAILABLE', message: 'This signup session cannot be resumed. Start a new one.' } });
  return res.json({ data: {
    state: decryptCustomerToken(encryptedState, masterKey), status: String(data.status), stage: String(data.stage || ''), action: typeof data.action === 'string' ? data.action : null,
    connectionMethod: data.connectionMethod === 'whatsapp_business_app_coexistence' ? 'whatsapp_business_app_coexistence' : 'standard_cloud_api',
    phones: Array.isArray(data.phoneOptions) ? data.phoneOptions.map((phone: Record<string, unknown>) => ({ id: phone.id, displayPhoneNumber: phone.displayPhoneNumber, verifiedName: phone.verifiedName, qualityRating: phone.qualityRating })) : [],
    selectedPhoneNumberId: typeof data.selectedPhoneNumberId === 'string' ? data.selectedPhoneNumberId : '',
    appId: META_APP_ID, configId: process.env.META_EMBEDDED_SIGNUP_V4_CONFIG_ID || '',
    graphApiVersion: graphVersionOrDefault(data.graphApiVersion || process.env.META_JS_ES_GRAPH_API_VERSION, 'v27.0'),
  } });
});

app.post('/api/meta/embedded-signup/sessions', async (req, res) => {
  const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : '';
  const connectionMethod = req.body?.connectionMethod === 'whatsapp_business_app_coexistence'
    ? 'whatsapp_business_app_coexistence' : req.body?.connectionMethod === undefined || req.body?.connectionMethod === 'standard_cloud_api'
      ? 'standard_cloud_api' : null;
  if (!connectionMethod) return res.status(400).json({ error: { code: 'INVALID_CONNECTION_METHOD', message: 'Choose standard Cloud API or WhatsApp Business App coexistence.' } });
  const access = await requireWorkspaceDeveloper(req, res, workspaceId);
  if (!access) return;
  const modeSnapshot = await db.doc('platform_config/global').get();
  if (!embeddedSignupServerGatesOpen() || normalizeEmbeddedSignupMode(modeSnapshot.get('metaEmbeddedSignupMode')) !== 'internal_testing' || !isEmbeddedSignupTestWorkspace(access.workspace) || !await embeddedSignupGrantIsActive(access.uid, workspaceId)) {
    return res.status(403).json({ error: { code: 'EMBEDDED_SIGNUP_NOT_AUTHORIZED', message: 'Internal Embedded Signup is disabled or this user and workspace have not been explicitly authorized.' } });
  }
  const appId = META_APP_ID;
  const configId = process.env.META_EMBEDDED_SIGNUP_V4_CONFIG_ID || '';
  const masterKey = await getRuntimeSecret('KONNECTOR_MASTER_KEY');
  if (!/^\d{5,32}$/.test(appId) || !/^\d{5,32}$/.test(configId) || !await getRuntimeSecret('META_APP_SECRET') || !masterKey) {
    return res.status(503).json({ error: { code: 'META_CONFIGURATION_UNAVAILABLE', message: 'Meta Embedded Signup server configuration is incomplete.' } });
  }
  const activeRef = embeddedSignupActiveSessionRef(access.uid, workspaceId);
  const activePointer = await activeRef.get();
  const pointedHash = typeof activePointer.get('stateHash') === 'string' ? activePointer.get('stateHash') as string : '';
  if (/^[a-f0-9]{64}$/.test(pointedHash)) {
    const pointedSession = await db.doc(`meta_js_signup_sessions/${pointedHash}`).get();
    const pointedData = pointedSession.data() || {};
    const expiresAt = activeReservationExpiresAt(pointedData.expiresAt);
    if (pointedSession.exists && pointedData.userUid === access.uid && pointedData.workspaceId === workspaceId && expiresAt > Date.now() && pointedData.status === 'processing') {
      return res.status(409).json({ error: { code: 'SIGNUP_SESSION_IN_PROGRESS', message: 'This signup is already being processed. Return to Workspace Settings shortly and resume it there.' } });
    }
    if (pointedSession.exists && pointedData.userUid === access.uid && pointedData.workspaceId === workspaceId && expiresAt > Date.now() && pointedData.status === 'awaiting_authorization' && pointedData.connectionMethod === connectionMethod) {
      const stored = await embeddedSignupSessionCredentialRef(pointedHash).get();
      if (typeof stored.get('signupStateEncrypted') === 'string') return res.json({ data: { state: decryptCustomerToken(stored.get('signupStateEncrypted'), masterKey), appId, configId, connectionMethod, graphApiVersion: graphVersionOrDefault(pointedData.graphApiVersion, 'v27.0'), expiresInSeconds: Math.max(1, Math.floor((expiresAt - Date.now()) / 1000)) } });
    }
    if (pointedSession.exists && pointedData.userUid === access.uid && pointedData.workspaceId === workspaceId && expiresAt > Date.now() && pointedData.status === 'processing') {
      return res.status(409).json({ error: { code: 'SIGNUP_SESSION_IN_PROGRESS', message: 'This signup is already being processed. Return to Workspace Settings shortly and resume it there.' } });
    }
    if (pointedSession.exists && pointedData.userUid === access.uid && pointedData.workspaceId === workspaceId && expiresAt > Date.now() && pointedData.status !== 'awaiting_authorization' && ['awaiting_phone_selection', 'action_required', 'registering_number', 'configuring_webhooks'].includes(String(pointedData.status))) {
      return res.status(409).json({ error: { code: 'SIGNUP_SESSION_MUST_BE_RESOLVED', message: 'Finish or cancel the current Meta setup before starting another connection method.' } });
    }
    if (pointedSession.exists && pointedData.userUid === access.uid && pointedData.workspaceId === workspaceId && pointedData.status === 'awaiting_authorization') {
      await pointedSession.ref.set({ status: 'cancelled', stage: 'replaced_before_authorization', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      await embeddedSignupSessionCredentialRef(pointedHash).delete().catch(() => {});
    }
    if (pointedSession.exists && pointedData.userUid === access.uid && pointedData.workspaceId === workspaceId && expiresAt <= Date.now()) {
      await expireEmbeddedSignupSession(pointedHash, access.uid, workspaceId);
    } else await activeRef.delete();
  }
  const { state, stateHash } = createSignupState();
  const sessionRef = db.doc(`meta_js_signup_sessions/${stateHash}`);
  await sessionRef.create({
    stateHash, workspaceId, userUid: access.uid, status: 'awaiting_authorization', stage: 'authorization',
    environment: 'internal_testing', connectionMethod, metaAppId: appId, graphApiVersion: embeddedSignupGraphVersion(process.env.META_JS_ES_GRAPH_API_VERSION),
    createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), expiresAt: new Date(Date.now() + 10 * 60_000),
  });
  await embeddedSignupSessionCredentialRef(stateHash).set({ signupStateEncrypted: encryptCustomerToken(state, masterKey), createdAt: FieldValue.serverTimestamp() });
  await activeRef.set({ uid: access.uid, workspaceId, stateHash, updatedAt: FieldValue.serverTimestamp() });
  return res.status(201).json({ data: { state, appId, configId, connectionMethod, graphApiVersion: embeddedSignupGraphVersion(process.env.META_JS_ES_GRAPH_API_VERSION), expiresInSeconds: 600 } });
});

app.post('/api/meta/embedded-signup/complete', async (req, res) => {
  const user = await verifySignupBearer(req, res);
  if (!user) return;
  let stateHash: string;
  let identifiers: ReturnType<typeof validateSignupIdentifiers>;
  let signupEvent: 'FINISH' | 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';
  try {
    stateHash = hashSignupState(req.body?.state);
    const message = parseEmbeddedSignupMessage(String(req.body?.eventOrigin || ''), req.body?.eventMessage);
    if (!message || message.kind !== 'finished') throw new Error('Meta SDK completion event was not valid.');
    identifiers = validateSignupIdentifiers(message.account);
    signupEvent = message.event;
  } catch { return res.status(400).json({ error: { code: 'INVALID_SIGNUP_RESPONSE', message: 'Meta signup completion event or state is invalid.' } }); }
  if (typeof req.body?.code !== 'string' || req.body.code.length < 8 || req.body.code.length > 4096) return res.status(400).json({ error: { code: 'AUTHORIZATION_CODE_REQUIRED', message: 'Meta did not return an authorization code.' } });
  const sessionRef = db.doc(`meta_js_signup_sessions/${stateHash}`);
  const requestId = crypto.randomUUID();
  let session: FirebaseFirestore.DocumentData | undefined;
  try {
    await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(sessionRef);
      if (!snapshot.exists || !signupStateIsUsable(snapshot.data() || {})) throw new Error('SESSION_INVALID');
      const data = snapshot.data()!;
      if (data.userUid !== user.uid) throw new Error('SESSION_USER_MISMATCH');
      if (!embeddedSignupEventMatchesMethod(signupEvent, data.connectionMethod)) throw new Error('SESSION_EVENT_MISMATCH');
      const [member, grant, workspace, config] = await Promise.all([
        transaction.get(db.doc(`workspaces/${data.workspaceId}/members/${user.uid}`)),
        transaction.get(db.doc(`${EMBEDDED_SIGNUP_ACCESS_COLLECTION}/${embeddedSignupAccessId(user.uid, String(data.workspaceId))}`)),
        transaction.get(db.doc(`workspaces/${data.workspaceId}`)),
        transaction.get(db.doc('platform_config/global')),
      ]);
      if (!member.exists || !['Owner', 'Administrator', 'Developer'].includes(String(member.get('role'))) || !grant.exists || grant.get('active') !== true ||
          !workspace.exists || !isEmbeddedSignupTestWorkspace(workspace.data() || {}) ||
          !embeddedSignupServerGatesOpen() || normalizeEmbeddedSignupMode(config.get('metaEmbeddedSignupMode')) !== 'internal_testing') throw new Error('MEMBERSHIP_REQUIRED');
      session = data;
      transaction.update(sessionRef, { status: 'processing', stage: 'authorization_exchange', requestId, updatedAt: FieldValue.serverTimestamp() });
    });
  } catch (error) {
    const code = (error as Error).message;
    if (code === 'SESSION_EVENT_MISMATCH') return res.status(400).json({ error: { code: 'SIGNUP_EVENT_METHOD_MISMATCH', message: 'Meta completion did not match the selected connection method. No connection was created.' } });
    return res.status(code === 'SESSION_USER_MISMATCH' || code === 'MEMBERSHIP_REQUIRED' ? 403 : 409).json({ error: { code: 'SIGNUP_SESSION_INVALID', message: 'Signup session is expired, already used, or belongs to another user.' } });
  }
  try {
    const appSecret = await getRuntimeSecret('META_APP_SECRET');
    const masterKey = await getRuntimeSecret('KONNECTOR_MASTER_KEY');
    const appId = META_APP_ID;
    const graphVersion = graphVersionOrDefault(session!.graphApiVersion, 'v27.0');
    if (!appSecret || !masterKey || appId !== session!.metaAppId) throw new Error('META_CREDENTIALS_UNAVAILABLE');
    const exchange = await exchangeEmbeddedSignupCode(appId, appSecret, String(req.body.code), graphVersion);
    const debugUrl = new URL(`https://graph.facebook.com/${graphVersion}/debug_token`);
    debugUrl.searchParams.set('input_token', exchange.accessToken);
    const debug = await metaGraphRequest<{ data?: Record<string, unknown> }>(debugUrl.toString(), `${appId}|${appSecret}`);
    const tokenInfo = debug.data || {};
    let tokenValidation: ReturnType<typeof validateEmbeddedSignupTokenInfo>;
    try { tokenValidation = validateEmbeddedSignupTokenInfo(tokenInfo, appId); }
    catch { throw Object.assign(new Error('Meta token did not match the Konnector app, required WhatsApp permissions, or valid expiry.'), { metaCode: 'TOKEN_APP_PERMISSION_OR_EXPIRY_INVALID', stage: 'token_validation' }); }
    const waba = await metaGraphRequest<{ id?: string }>(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(identifiers.wabaId)}?fields=id`, exchange.accessToken);
    if (waba.id !== identifiers.wabaId) throw Object.assign(new Error('Meta WABA ownership could not be confirmed.'), { metaCode: 'WABA_OWNERSHIP_MISMATCH', stage: 'asset_validation' });
    const allPhoneNumbers = await discoverCustomerPhoneNumbers(graphVersion, identifiers.wabaId, exchange.accessToken);
    const eligibleNumbers = allPhoneNumbers.filter((item) => !item.code_verification_status || String(item.code_verification_status).toUpperCase() === 'VERIFIED');
    if (!eligibleNumbers.length) throw Object.assign(new Error('The selected WABA has no verified WhatsApp phone numbers.'), { metaCode: 'NO_ELIGIBLE_PHONE_NUMBERS', stage: 'asset_validation' });
    const eventSelected = identifiers.phoneNumberId;
    if (eventSelected && !eligibleNumbers.some((item) => item.id === eventSelected)) throw Object.assign(new Error('The SDK phone number does not belong to the authorized WABA.'), { metaCode: 'PHONE_NUMBER_NOT_IN_WABA', stage: 'asset_validation' });
    const options = eligibleNumbers.map((item) => ({
      id: item.id, displayPhoneNumber: String(item.display_phone_number || ''), verifiedName: String(item.verified_name || ''),
      qualityRating: String(item.quality_rating || ''), codeVerificationStatus: String(item.code_verification_status || ''), platformType: String(item.platform_type || ''), isOnBizApp: item.is_on_biz_app === true,
    }));
    const tokenExpirySeconds = [tokenValidation.expiresAtSeconds, tokenValidation.dataAccessExpiresAtSeconds].filter((value) => value > 0).sort((a, b) => a - b)[0] || 0;
    const tokenExpiresAt = tokenExpirySeconds > 0 ? new Date(tokenExpirySeconds * 1000) : exchange.expiresInSeconds ? new Date(Date.now() + exchange.expiresInSeconds * 1000) : null;
    const scopes = tokenValidation.scopes;
    const credentialRef = embeddedSignupSessionCredentialRef(stateHash);
    await credentialRef.set({ customerBusinessTokenEncrypted: encryptCustomerToken(exchange.accessToken, masterKey), tokenEncryptionVersion: 'v1', createdAt: FieldValue.serverTimestamp() });
    // The browser's business_id is an SDK hint, not proof of portfolio ownership.
    // Keep only server-validated WABA/phone identifiers unless a portfolio can
    // be independently verified through a supported Meta asset edge.
    const nextSession = { ...session!, wabaId: identifiers.wabaId, signupEvent, phoneOptions: options, grantedPermissions: scopes.filter((scope): scope is string => typeof scope === 'string'), tokenExpiresAt, status: 'awaiting_phone_selection', stage: 'asset_validation', updatedAt: FieldValue.serverTimestamp(), requestId };
    await sessionRef.set(nextSession, { merge: true });
    const selectedNumberId = options.length === 1 ? String(options[0].id) : '';
    if (selectedNumberId) {
      const result = await finishEmbeddedSignupResponse(res, stateHash, nextSession, user, selectedNumberId);
      return result;
    }
    return res.status(200).json({ data: { status: 'awaiting_phone_selection', phones: options.map(({ id, displayPhoneNumber, verifiedName, qualityRating }) => ({ id, displayPhoneNumber, verifiedName, qualityRating })) } });
  } catch (error) {
    const safe = sanitizeMetaError(error, [String(req.body.code || ''), META_APP_ID ? `${META_APP_ID}|${await getRuntimeSecret('META_APP_SECRET')}` : '']);
    const stage = error && typeof error === 'object' && typeof (error as Record<string, unknown>).stage === 'string' ? String((error as Record<string, unknown>).stage) : 'authorization_exchange';
    await sessionRef.set({ status: 'failed', stage, errorCategory: safe.category || 'META_AUTHORIZATION_FAILED', lastHttpStatus: safe.httpStatus ?? null, lastMetaCode: safe.metaCode ?? null, lastMetaSubcode: safe.metaSubcode ?? null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    logger.warn('Meta Embedded Signup authorization could not be validated.', { correlationId: requestId, workspaceId: session?.workspaceId, userUid: user.uid, stage, category: safe.category, httpStatus: safe.httpStatus, metaCode: safe.metaCode, metaSubcode: safe.metaSubcode });
    return res.status(502).json({ error: { code: 'EMBEDDED_SIGNUP_AUTHORIZATION_FAILED', message: embeddedErrorCategory(error).message, correlationId: requestId } });
  }
});

app.post('/api/meta/embedded-signup/select-phone', async (req, res) => {
  const user = await verifySignupBearer(req, res);
  if (!user) return;
  let stateHash: string;
  try { stateHash = hashSignupState(req.body?.state); } catch { return res.status(400).json({ error: { code: 'INVALID_SIGNUP_STATE', message: 'Signup session is invalid.' } }); }
  const sessionSnapshot = await db.doc(`meta_js_signup_sessions/${stateHash}`).get();
  const session = sessionSnapshot.data();
  if (!sessionSnapshot.exists || session?.userUid !== user.uid || !(session.expiresAt instanceof Date ? session.expiresAt.getTime() : session.expiresAt?.toMillis?.()) || Number(session.expiresAt instanceof Date ? session.expiresAt.getTime() : session.expiresAt.toMillis()) <= Date.now()) return res.status(409).json({ error: { code: 'SIGNUP_SESSION_INVALID', message: 'Signup session expired. Start again.' } });
  if (!await embeddedSignupSessionIsAuthorized(session, user.uid)) return res.status(403).json({ error: { code: 'EMBEDDED_SIGNUP_NOT_AUTHORIZED', message: 'Workspace access or internal signup authorization changed. Start a new authorized session.' } });
  if (!['awaiting_phone_selection', 'action_required', 'registering_number', 'configuring_webhooks'].includes(String(session.status))) return res.status(409).json({ error: { code: 'SIGNUP_SESSION_STATE_INVALID', message: 'This signup session cannot select a phone number.' } });
  const phoneNumberId = typeof req.body?.phoneNumberId === 'string' ? req.body.phoneNumberId : '';
  if (!session.phoneOptions?.some((phone: Record<string, unknown>) => phone.id === phoneNumberId)) return res.status(400).json({ error: { code: 'PHONE_NOT_IN_AUTHORIZED_WABA', message: 'Choose a phone number returned from the authorized WhatsApp Business Account.' } });
  const secret = await getRuntimeSecret('KONNECTOR_MASTER_KEY');
  const credential = await embeddedSignupSessionCredentialRef(stateHash).get();
  if (!secret || typeof credential.get('customerBusinessTokenEncrypted') !== 'string') return res.status(409).json({ error: { code: 'SIGNUP_CREDENTIAL_EXPIRED', message: 'Temporary authorization expired. Start a new signup session.' } });
  return finishEmbeddedSignupResponse(res, stateHash, session, user, phoneNumberId);
});

app.post('/api/meta/embedded-signup/register-number', async (req, res) => {
  const user = await verifySignupBearer(req, res);
  if (!user) return;
  let stateHash: string;
  let pin: string;
  try { stateHash = hashSignupState(req.body?.state); pin = validateRegistrationPin(req.body?.pin); }
  catch { return res.status(400).json({ error: { code: 'INVALID_REGISTRATION_REQUEST', message: 'A valid signup session and six-digit PIN are required.' } }); }
  const sessionSnapshot = await db.doc(`meta_js_signup_sessions/${stateHash}`).get();
  const session = sessionSnapshot.data();
  if (!sessionSnapshot.exists || session?.userUid !== user.uid || session.status !== 'action_required' || session.action !== 'register_number' || !session.selectedPhoneNumberId) return res.status(409).json({ error: { code: 'REGISTRATION_NOT_AVAILABLE', message: 'Number registration is not available for this session.' } });
  if (session.connectionMethod === 'whatsapp_business_app_coexistence') return res.status(409).json({ error: { code: 'COEXISTENCE_REGISTRATION_BLOCKED', message: 'WhatsApp Business App coexistence numbers are already registered. Konnector will not submit Cloud API phone registration for this connection.' } });
  const expires = session.expiresAt instanceof Date ? session.expiresAt.getTime() : session.expiresAt?.toMillis?.() || 0;
  if (expires <= Date.now()) return res.status(409).json({ error: { code: 'SIGNUP_SESSION_EXPIRED', message: 'Signup session expired. Start again.' } });
  if (!await embeddedSignupSessionIsAuthorized(session, user.uid)) return res.status(403).json({ error: { code: 'EMBEDDED_SIGNUP_NOT_AUTHORIZED', message: 'Workspace access or internal signup authorization changed. Start a new authorized session.' } });
  const secret = await getRuntimeSecret('KONNECTOR_MASTER_KEY');
  const credential = await embeddedSignupSessionCredentialRef(stateHash).get();
  if (!secret || typeof credential.get('customerBusinessTokenEncrypted') !== 'string') return res.status(409).json({ error: { code: 'SIGNUP_CREDENTIAL_EXPIRED', message: 'Temporary authorization expired. Start a new signup session.' } });
  const token = decryptCustomerToken(credential.get('customerBusinessTokenEncrypted'), secret);
  const version = graphVersionOrDefault(session.graphApiVersion, 'v27.0');
  const phoneState = await getSignupPhoneStatus(version, String(session.selectedPhoneNumberId), token);
  if (metaPhoneRegistrationAction(phoneState) === 'ready') return finishEmbeddedSignupResponse(res, stateHash, session, user, String(session.selectedPhoneNumberId));
  if (String(phoneState.code_verification_status || '').toUpperCase() !== 'VERIFIED' || !['PENDING', 'UNVERIFIED'].includes(String(phoneState.status || '').toUpperCase())) return res.status(409).json({ error: { code: 'NUMBER_REGISTRATION_UNSAFE', message: 'Meta has not confirmed this number is eligible for registration. No provider change was made.' } });
  const sessionRef = db.doc(`meta_js_signup_sessions/${stateHash}`);
  let claimed = false;
  await db.runTransaction(async (transaction) => {
    const latest = await transaction.get(sessionRef);
    if (!latest.exists || latest.get('userUid') !== user.uid || latest.get('status') !== 'action_required' || latest.get('action') !== 'register_number' || latest.get('registrationRequestedAt')) return;
    transaction.update(sessionRef, { status: 'registering_number', stage: 'number_registration', action: 'registration_pending', registrationAttemptStartedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    claimed = true;
  });
  if (!claimed) return res.status(409).json({ error: { code: 'REGISTRATION_ALREADY_IN_PROGRESS', message: 'A number registration attempt is already in progress or has been accepted. Check its status before retrying.' } });
  try {
    await metaGraphRequest(`https://graph.facebook.com/${version}/${encodeURIComponent(String(session.selectedPhoneNumberId))}/register`, token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', pin }) });
  } catch (error) {
    const safe = sanitizeMetaError(error, [token, pin]);
    logger.warn('Meta phone registration did not complete.', { correlationId: crypto.randomUUID(), workspaceId: session.workspaceId, userUid: user.uid, stage: 'number_registration', category: safe.category, metaCode: safe.metaCode, metaSubcode: safe.metaSubcode });
    const definitivelyRejected = typeof safe.httpStatus === 'number' && safe.httpStatus >= 400 && safe.httpStatus < 500;
    await sessionRef.set(definitivelyRejected
      ? { status: 'action_required', action: 'register_number', registrationAttemptStartedAt: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }
      : { status: 'registering_number', action: 'registration_pending', registrationRequestedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (!definitivelyRejected) return res.status(202).json({ data: { status: 'registering_number', action: 'registration_pending', phoneNumberId: String(session.selectedPhoneNumberId), message: 'Meta did not return a definitive registration result. Konnector will not submit this operation again automatically. Check the number status or contact support.' } });
    return res.status(502).json({ error: { code: 'NUMBER_REGISTRATION_FAILED', message: 'Meta did not confirm number registration. Check the PIN or contact Meta support.' } });
  }
  await sessionRef.set({ status: 'registering_number', stage: 'number_registration', registrationRequestedAt: FieldValue.serverTimestamp(), action: 'registration_pending', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  let registrationStatus: Record<string, unknown>;
  try { registrationStatus = await getSignupPhoneStatus(version, String(session.selectedPhoneNumberId), token); }
  catch { return res.status(202).json({ data: { status: 'registering_number', action: 'registration_pending', phoneNumberId: String(session.selectedPhoneNumberId), message: 'Meta accepted the registration request. Konnector will not submit it again automatically; check the number status shortly.' } }); }
  const registered = metaPhoneRegistrationAction(registrationStatus) === 'ready';
  if (!registered) return res.status(202).json({ data: { status: 'registering_number', action: 'registration_pending', phoneNumberId: String(session.selectedPhoneNumberId), message: 'Meta accepted the registration request. Konnector will connect the number after Meta confirms its status; check again shortly.' } });
  return finishEmbeddedSignupResponse(res, stateHash, { ...session, status: 'registering_number', registrationRequestedAt: new Date() }, user, String(session.selectedPhoneNumberId));
});

app.post('/api/meta/coexistence/sync', async (req, res) => {
  const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId : '';
  const integrationId = typeof req.body?.integrationId === 'string' ? req.body.integrationId : '';
  const syncType = req.body?.syncType === 'contacts' ? 'contacts' : req.body?.syncType === 'history' ? 'history' : null;
  if (!syncType || req.body?.consentConfirmed !== true) return res.status(400).json({ error: { code: 'SYNC_CONSENT_REQUIRED', message: 'Confirm the business customer’s consent before requesting contact or chat history synchronization.' } });
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(integrationId)) return res.status(400).json({ error: { code: 'INVALID_INTEGRATION', message: 'A valid WhatsApp connection is required.' } });
  const access = await requireWorkspaceDeveloper(req, res, workspaceId);
  if (!access) return;
  const integrationRef = db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`);
  const statusField = syncType === 'contacts' ? 'coexistenceContactsSyncStatus' : 'coexistenceHistorySyncStatus';
  const requestedAtField = syncType === 'contacts' ? 'coexistenceContactsSyncRequestedAt' : 'coexistenceHistorySyncRequestedAt';
  const requestIdField = syncType === 'contacts' ? 'coexistenceContactsSyncRequestId' : 'coexistenceHistorySyncRequestId';
  let integration: FirebaseFirestore.DocumentData | undefined;
  let claimed = false;
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(integrationRef);
    if (!snapshot.exists) return;
    integration = snapshot.data();
    if (integration?.status !== 'connected' || integration?.provider !== 'whatsapp' || integration?.connectionMethod !== 'whatsapp_business_app_coexistence' || integration?.coexistenceStatus !== 'active') return;
    if (!canStartCoexistenceSync(integration[statusField])) return;
    transaction.update(integrationRef, {
      [statusField]: 'requesting', [requestedAtField]: FieldValue.serverTimestamp(),
      [`${syncType}SyncConsentConfirmedAt`]: FieldValue.serverTimestamp(),
      [`${syncType}SyncConsentConfirmedBy`]: access.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
    claimed = true;
  });
  if (!integration) return res.status(404).json({ error: { code: 'INTEGRATION_NOT_FOUND', message: 'WhatsApp connection was not found in this workspace.' } });
  if (integration.status !== 'connected' || integration.connectionMethod !== 'whatsapp_business_app_coexistence' || integration.coexistenceStatus !== 'active') return res.status(409).json({ error: { code: 'COEXISTENCE_NOT_READY', message: 'Verified WhatsApp Business App coexistence is required before synchronizing data.' } });
  if (!claimed) return res.status(409).json({ error: { code: 'SYNC_ALREADY_REQUESTED', message: 'Meta permits this synchronization request once per onboarding. The current status is shown in Workspace Settings; contact support before attempting any recovery.' } });
  let token = '';
  try { token = await getIntegrationToken(workspaceId, integrationId, integration); }
  catch { /* The error response below remains sanitized. */ }
  if (!token) {
    await integrationRef.update({ [statusField]: 'failed', [`${syncType}SyncErrorCategory`]: 'CREDENTIAL_UNAVAILABLE', updatedAt: FieldValue.serverTimestamp() });
    return res.status(503).json({ error: { code: 'CREDENTIAL_UNAVAILABLE', message: 'The encrypted customer authorization is unavailable. The one-time request was not retried; contact support before another attempt.' } });
  }
  const graphVersion = embeddedSignupGraphVersion(integration.graphApiVersion || process.env.META_JS_ES_GRAPH_API_VERSION);
  try {
    const result = await metaGraphRequest<{ request_id?: string }>(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(String(integration.phoneNumberId))}/smb_app_data`,
      token,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', sync_type: syncType === 'contacts' ? 'smb_app_state_sync' : 'history' }) },
    );
    const requestId = typeof result.request_id === 'string' ? result.request_id.slice(0, 128) : '';
    await integrationRef.update({ [statusField]: 'requested', [requestIdField]: requestId || null, [`${syncType}SyncErrorCategory`]: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
    await db.collection(`workspaces/${workspaceId}/audit_logs`).add({
      workspaceId, actorUid: access.uid, actorName: String(access.email || 'Workspace administrator').slice(0, 120),
      action: syncType === 'contacts' ? 'integration.coexistence.contacts_sync_requested' : 'integration.coexistence.history_sync_requested',
      resourceType: 'integration', resourceId: integrationId,
      summary: `Requested one-time WhatsApp Business App ${syncType} synchronization after user confirmation.`,
      createdAt: FieldValue.serverTimestamp(),
    });
    return res.status(202).json({ data: { status: 'requested', message: syncType === 'history'
      ? 'Meta accepted the one-time history request. It will only share history if the business permits it; Konnector will report completion from Meta webhooks.'
      : 'Meta accepted the one-time contacts request. Contact updates will appear as Meta sends synchronization webhooks.' } });
  } catch (error) {
    const safe = sanitizeMetaError(error, [token]);
    await integrationRef.update({ [statusField]: 'failed', [`${syncType}SyncErrorCategory`]: safe.category || 'META_REQUEST_FAILED', updatedAt: FieldValue.serverTimestamp() });
    logger.warn('Meta Coexistence synchronization request failed.', { correlationId: crypto.randomUUID(), workspaceId, integrationId, syncType, category: safe.category, httpStatus: safe.httpStatus, metaCode: safe.metaCode, metaSubcode: safe.metaSubcode });
    return res.status(502).json({ error: { code: 'COEXISTENCE_SYNC_REQUEST_FAILED', message: 'Meta did not confirm the one-time synchronization request. Konnector will not automatically retry because Meta allows a single request per onboarding.' } });
  }
});

app.post('/api/meta/embedded-signup/cancel', async (req, res) => {
  const user = await verifySignupBearer(req, res);
  if (!user) return;
  let stateHash: string;
  try { stateHash = hashSignupState(req.body?.state); } catch { return res.status(400).json({ error: { code: 'INVALID_SIGNUP_STATE', message: 'Signup session is invalid.' } }); }
  const sessionRef = db.doc(`meta_js_signup_sessions/${stateHash}`);
  let cancelled = false;
  await db.runTransaction(async (transaction) => {
    const session = await transaction.get(sessionRef);
    if (!session.exists || session.get('userUid') !== user.uid || ['connected', 'cancelled'].includes(String(session.get('status')))) return;
    const data = session.data() || {};
    const workspaceId = String(data.workspaceId || '');
    const wabaId = String(data.wabaId || '');
    const phoneNumberId = String(data.selectedPhoneNumberId || '');
    const integrationId = wabaId && phoneNumberId ? `meta_${crypto.createHash('sha256').update(`${wabaId}:${phoneNumberId}`).digest('hex').slice(0, 32)}` : '';
    const pointerRef = embeddedSignupActiveSessionRef(user.uid, workspaceId);
    const privateCredentialRef = embeddedSignupSessionCredentialRef(stateHash);
    const wabaBindingRef = wabaId ? db.doc(`meta_waba_bindings/${crypto.createHash('sha256').update(wabaId).digest('hex')}`) : null;
    const phoneBindingRef = phoneNumberId ? db.doc(`meta_phone_bindings/${crypto.createHash('sha256').update(phoneNumberId).digest('hex')}`) : null;
    const integrationRef = integrationId ? db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`) : null;
    const [pointer, credential, wabaBinding, phoneBinding, integration] = await Promise.all([
      transaction.get(pointerRef), transaction.get(privateCredentialRef),
      wabaBindingRef ? transaction.get(wabaBindingRef) : Promise.resolve(null),
      phoneBindingRef ? transaction.get(phoneBindingRef) : Promise.resolve(null),
      integrationRef ? transaction.get(integrationRef) : Promise.resolve(null),
    ]);
    transaction.update(sessionRef, { status: 'cancelled', stage: 'cancelled', updatedAt: FieldValue.serverTimestamp() });
    transaction.delete(privateCredentialRef);
    if (pointer.exists && pointer.get('stateHash') === stateHash) transaction.delete(pointerRef);
    if (wabaBindingRef && wabaBinding?.exists && wabaBinding.get('status') === 'reserved' && wabaBinding.get('stateHash') === stateHash) transaction.delete(wabaBindingRef);
    if (phoneBindingRef && phoneBinding?.exists && phoneBinding.get('status') === 'reserved' && phoneBinding.get('stateHash') === stateHash) transaction.delete(phoneBindingRef);
    if (integrationRef && integration?.exists && integration.get('onboardingMethod') === 'embedded_signup' && integration.get('status') !== 'connected' && integration.get('createdBy') === user.uid && integration.get('hasStoredCredentials') !== true) transaction.delete(integrationRef);
    cancelled = true;
  });
  return res.json({ cancelled, providerAssetsDeleted: false });
});

// A Konnector platform administrator must independently verify customer authorization
// before claiming a PARTNER_ADDED WABA for a workspace. This API is off by default.
app.post('/api/meta/onboarding/claim', async (req: Request, res: Response) => {
  if (process.env.META_HOSTED_ES_ONBOARDING_ENABLED !== 'true') {
    return res.status(403).json({ error: { code: 'ONBOARDING_DISABLED', message: 'Meta onboarding is not enabled.' } });
  }
  const bearer = req.header('authorization') || '';
  if (!bearer.startsWith('Bearer ')) {
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
  }
  let decoded;
  try {
    decoded = await getAuth().verifyIdToken(bearer.slice(7).trim(), true);
  } catch {
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Firebase authentication is required.' } });
  }
  if (decoded.email_verified !== true) {
    return res.status(403).json({ error: { code: 'EMAIL_NOT_VERIFIED', message: 'A verified administrator account is required.' } });
  }
  const adminDoc = await db.doc(`admins/${decoded.uid}`).get();
  const platformAdmin = adminDoc.exists || (typeof decoded.email === 'string' && PLATFORM_ADMIN_EMAILS.has(decoded.email.trim().toLowerCase()));
  if (!platformAdmin) {
    return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Platform administrator authorization is required.' } });
  }

  const { workspaceId, wabaId, verificationReference } = req.body || {};
  if (typeof workspaceId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId) ||
      typeof wabaId !== 'string' || !/^\d{1,64}$/.test(wabaId) ||
      typeof verificationReference !== 'string' || verificationReference.trim().length < 4 || verificationReference.length > 256) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Workspace, WABA and authorization verification reference are required.' } });
  }
  if (!(await db.doc(`workspaces/${workspaceId}`).get()).exists) {
    return res.status(404).json({ error: { code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' } });
  }

  const wabaHash = safeMetaDocumentId(wabaId);
  const pendingRef = db.doc(`meta_hosted_onboarding_pending/${wabaHash}`);
  const claimRef = db.doc(`meta_hosted_onboarding_claims/${wabaHash}`);
  const pending = await pendingRef.get();
  const existingClaim = await claimRef.get();
  const pendingData = pending.data();
  if (!pending.exists || pendingData?.wabaId !== wabaId || !canClaimPartnerAdded(platformAdmin, pendingData?.status, existingClaim.exists)) {
    return res.status(409).json({ error: { code: 'ONBOARDING_NOT_CLAIMABLE', message: 'No unclaimed PARTNER_ADDED event is available for this WABA.' } });
  }

  const [appSecret, systemUserToken, masterKey] = await Promise.all([
    getRuntimeSecret('META_APP_SECRET'),
    getRuntimeSecret('META_SYSTEM_USER_TOKEN'),
    getRuntimeSecret('KONNECTOR_MASTER_KEY'),
  ]);
  if (!appSecret || !systemUserToken || !masterKey) {
    return res.status(503).json({ error: { code: 'META_CREDENTIALS_UNAVAILABLE', message: 'Required server credentials are not configured in Firebase Secret Manager.' } });
  }
  const appId = META_APP_ID;
  const graphApiVersion = process.env.META_GRAPH_API_VERSION || 'v22.0';
  if (!appId) {
    return res.status(503).json({ error: { code: 'META_CONFIGURATION_UNAVAILABLE', message: 'Meta app configuration is incomplete.' } });
  }

  const lockId = crypto.randomUUID();
  try {
    await db.runTransaction(async (transaction) => {
      const [freshPending, existingClaim] = await Promise.all([
        transaction.get(pendingRef), transaction.get(claimRef),
      ]);
      if (!freshPending.exists || existingClaim.exists || freshPending.data()?.status !== 'awaiting_workspace_claim') {
        throw new Error('CLAIM_CONFLICT');
      }
      transaction.update(pendingRef, {
        status: 'claiming',
        claimLockId: lockId,
        targetWorkspaceId: workspaceId,
        claimInitiatedBy: decoded.uid,
        claimInitiatedAt: FieldValue.serverTimestamp(),
      });
    });

    const ownerBusinessId = String(pendingData.ownerBusinessId || '');
    const customerToken = await retrieveCustomerBusinessToken(
      graphApiVersion, ownerBusinessId, systemUserToken, appSecret,
    );
    const phoneNumbers = await discoverCustomerPhoneNumbers(graphApiVersion, wabaId, customerToken);
    if (phoneNumbers.length > 240) throw new Error('Phone number count exceeds supported limit');

    const integrations = phoneNumbers.map((phone) => {
      const integrationId = `meta_${crypto.createHash('sha256').update(`${wabaId}:${phone.id}`).digest('hex').slice(0, 32)}`;
      return {
        integrationId,
        phone,
        encryptedToken: encryptCustomerToken(customerToken, masterKey),
      };
    });
    const completionTime = FieldValue.serverTimestamp();
    await db.runTransaction(async (transaction) => {
      const [freshPending, existingClaim] = await Promise.all([
        transaction.get(pendingRef), transaction.get(claimRef),
      ]);
      if (!freshPending.exists || existingClaim.exists || freshPending.data()?.claimLockId !== lockId ||
          freshPending.data()?.targetWorkspaceId !== workspaceId) {
        throw new Error('CLAIM_CONFLICT');
      }
      transaction.create(claimRef, {
        wabaId,
        ownerBusinessId,
        workspaceId,
        claimedBy: decoded.uid,
        claimedAt: completionTime,
        verificationReference: verificationReference.trim(),
        status: 'associated',
      });
      for (const integration of integrations) {
        const integrationRef = db.doc(`workspaces/${workspaceId}/integrations/${integration.integrationId}`);
        const privateCredentialRef = db.doc(privateCredentialDocumentPath(workspaceId, integration.integrationId));
        transaction.create(integrationRef, {
          id: integration.integrationId,
          workspaceId,
          provider: 'whatsapp',
          label: integration.phone.verified_name || integration.phone.display_phone_number || `WhatsApp ${integration.phone.id}`,
          onboardingMethod: 'embedded_signup',
          mode: 'production',
          status: 'connected',
          wabaId,
          phoneNumberId: integration.phone.id,
          displayPhoneNumber: integration.phone.display_phone_number || '',
          metaAppId: appId,
          graphApiVersion,
          hasStoredCredentials: true,
          healthStatus: 'healthy',
          createdBy: decoded.uid,
          createdAt: completionTime,
          updatedAt: completionTime,
        });
        transaction.create(privateCredentialRef, {
          provider: 'whatsapp',
          wabaId,
          ownerBusinessId,
          phoneNumberId: integration.phone.id,
          customerBusinessTokenEncrypted: integration.encryptedToken,
          tokenEncryptionVersion: 'v1',
          phoneNumberMetadata: integration.phone,
          createdAt: completionTime,
        });
      }
      transaction.update(pendingRef, {
        status: 'associated',
        workspaceId,
        integrationIds: integrations.map((item) => item.integrationId),
        associatedAt: completionTime,
        associatedBy: decoded.uid,
        verificationReference: verificationReference.trim(),
        claimLockId: FieldValue.delete(),
      });
    });

    return res.status(200).json({
      associated: true,
      workspaceId,
      wabaId,
      integrationCount: integrations.length,
      message: 'The account is associated. Any additional Meta registration or webhook subscription steps remain pending documented requirements.',
    });
  } catch {
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(pendingRef);
      if (current.exists && current.data()?.claimLockId === lockId) {
        transaction.update(pendingRef, {
          status: 'awaiting_workspace_claim',
          claimLockId: FieldValue.delete(),
          targetWorkspaceId: FieldValue.delete(),
          claimInitiatedBy: FieldValue.delete(),
          claimInitiatedAt: FieldValue.delete(),
        });
      }
    });
    return res.status(502).json({ error: { code: 'META_ONBOARDING_FAILED', message: 'The customer account could not be securely associated. No access token was returned.' } });
  }
});

export const api = onRequest({ region: 'europe-west1', cors: false, secrets: [KONNECTOR_SECRETS] }, app);

async function usageForBillingMonth(accountId: string, window: { month: string; start: Date; end: Date }) {
  const links = await db.collection(`billing_accounts/${accountId}/workspaces`).get();
  const workspaceUsage = await Promise.all(links.docs.map(async (link) => {
    const workspaceId = String(link.get('workspaceId') || link.id);
    const linkedAtMs = timestampMillis(link.get('linkedAt'));
    const start = linkedAtMs === null ? window.start : new Date(Math.max(window.start.getTime(), linkedAtMs));
    const base = db.collectionGroup('messages')
      .where('workspaceId', '==', workspaceId)
      .where('createdAt', '>=', start)
      .where('createdAt', '<', window.end)
      .orderBy('createdAt', 'asc');
    const records: Array<{ documentId: string; data: Record<string, unknown> }> = [];
    let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    let pageSnapshot: FirebaseFirestore.QuerySnapshot;
    do {
      let page = base.limit(1000);
      if (cursor) page = page.startAfter(cursor) as typeof page;
      pageSnapshot = await page.get();
      for (const message of pageSnapshot.docs) {
        cursor = message;
        records.push({ documentId: message.id, data: message.data() });
      }
    } while (pageSnapshot.size === 1000);
    return summarizeBillableMessages(records, window, linkedAtMs === null ? undefined : new Date(linkedAtMs));
  }));
  return workspaceUsage.reduce((total, usage) => ({
    inboundMessages: total.inboundMessages + usage.inboundMessages,
    outboundMessages: total.outboundMessages + usage.outboundMessages,
    amountCents: total.amountCents + usage.amountCents,
  }), { inboundMessages: 0, outboundMessages: 0, amountCents: 0 });
}

async function settleBillingInvoices(accountRef: FirebaseFirestore.DocumentReference, cycleMonth: string, invoiceMonths: string[], chargeReference: string, amountCents: number) {
  const timestamp = FieldValue.serverTimestamp();
  const chargeRef = accountRef.collection('charges').doc(cycleMonth);
  const invoiceRefs = invoiceMonths.map((month) => accountRef.collection('invoices').doc(month));
  for (let offset = 0; offset < invoiceRefs.length; offset += 400) {
    const batch = db.batch();
    for (const invoiceRef of invoiceRefs.slice(offset, offset + 400)) {
      batch.set(invoiceRef, { status: 'paid', paidAt: timestamp, chargeReference, updatedAt: timestamp }, { merge: true });
    }
    await batch.commit();
  }
  await chargeRef.set({ status: 'paid', amountCents, completedAt: timestamp, updatedAt: timestamp }, { merge: true });
}

async function markBillingAccountState(accountId: string, status: 'active' | 'past_due' | 'setup_required') {
  const accountRef = db.doc(`billing_accounts/${accountId}`);
  await accountRef.set({ status, billingEnabled: status !== 'setup_required', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await setLinkedWorkspaceBillingState(accountId, status);
}

async function verifyExistingPaystackCharge(secretKey: string, reference: string, amountCents: number) {
  try {
    const result = await paystackRequest(secretKey, `transaction/verify/${encodeURIComponent(reference)}`);
    return result.status === 'success' && Number(result.amount) === amountCents && result.currency === 'ZAR' && result.reference === reference
      ? 'success' as const
      : result.status === 'failed' ? 'failed' as const : 'pending' as const;
  } catch (error) {
    if (error instanceof PaystackRequestError && error.httpStatus >= 400 && error.httpStatus < 500) return 'failed' as const;
    return 'pending' as const;
  }
}

async function chargeOneBillingAccount(accountSnapshot: FirebaseFirestore.DocumentSnapshot, secretKey: string, cycleMonth: string, dueMonth: { month: string; start: Date; end: Date }, allowRetry = false) {
  const accountId = accountSnapshot.id;
  const accountRef = accountSnapshot.ref;
  const invoiceRef = accountRef.collection('invoices').doc(dueMonth.month);
  if (!(await invoiceRef.get()).exists) {
    const usage = await usageForBillingMonth(accountId, dueMonth);
    await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(invoiceRef);
      if (!existing.exists) transaction.create(invoiceRef, {
        id: dueMonth.month, month: dueMonth.month, accountId, currency: 'ZAR',
        inboundMessages: usage.inboundMessages, outboundMessages: usage.outboundMessages,
        amountCents: usage.amountCents, status: usage.amountCents > 0 ? 'unpaid' : 'paid',
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      });
    });
  }

  const cycleRef = accountRef.collection('charges').doc(cycleMonth);
  const cycle = await cycleRef.get();
  if (cycle.exists && ['paid', 'carried_forward'].includes(String(cycle.get('status')))) return;
  if (cycle.exists && ['failed', 'requires_action'].includes(String(cycle.get('status'))) && !allowRetry) return;
  if (cycle.exists && ['failed', 'requires_action'].includes(String(cycle.get('status'))) && allowRetry) {
    await cycleRef.set({ status: 'retrying', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  if (cycle.exists && cycle.get('status') === 'processing') {
    const pendingReference = String(cycle.get('paystackReference') || '');
    const pendingAmount = Number(cycle.get('amountCents') || 0);
    if (!pendingReference || !pendingAmount) return;
    const verified = await verifyExistingPaystackCharge(secretKey, pendingReference, pendingAmount);
    if (verified === 'pending') return;
    if (verified === 'success') {
      const invoiceMonths = Array.isArray(cycle.get('invoiceMonths')) ? cycle.get('invoiceMonths') as string[] : [];
      await settleBillingInvoices(accountRef, cycleMonth, invoiceMonths, pendingReference, pendingAmount);
      await markBillingAccountState(accountId, 'active');
      return;
    }
    await cycleRef.set({ status: 'failed', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }

  const invoiceSnapshot = await accountRef.collection('invoices').get();
  const unpaid = invoiceSnapshot.docs.filter((invoice) => invoice.get('status') !== 'paid' && Number(invoice.get('amountCents') || 0) > 0);
  const amountCents = unpaid.reduce((total, invoice) => total + Number(invoice.get('amountCents') || 0), 0);
  if (amountCents < PAYSTACK_MINIMUM_CHARGE_CENTS) {
    await cycleRef.set({ id: cycleMonth, month: cycleMonth, status: 'carried_forward', amountCents, invoiceMonths: unpaid.map((invoice) => invoice.id), currency: 'ZAR', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await markBillingAccountState(accountId, 'active');
    return;
  }

  const account = (await accountRef.get()).data() || {};
  const methodIds = [String(account.primaryPaymentMethodId || ''), String(account.secondaryPaymentMethodId || '')].filter(Boolean);
  const methods = await Promise.all(methodIds.map(async (id) => ({ id, snapshot: await accountRef.collection('payment_methods').doc(id).get() })));
  const activeMethods = methods.filter((item) => item.snapshot.exists && item.snapshot.get('status') === 'active' && item.snapshot.get('authorizationCode'));
  if (activeMethods.length === 0) {
    await markBillingAccountState(accountId, 'past_due');
    return;
  }

  const invoiceMonths = unpaid.map((invoice) => invoice.id);
  const attemptId = crypto.randomBytes(8).toString('hex');
  for (const [index, method] of activeMethods.entries()) {
    const chargeReference = `konchg_${cycleMonth.replace('-', '')}_${index + 1}_${attemptId}`;
    await cycleRef.set({
      id: cycleMonth, month: cycleMonth, status: 'processing', amountCents,
      currency: 'ZAR', invoiceMonths, paystackReference: chargeReference,
      paymentMethodId: method.id, attempt: index + 1, updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    try {
      const result = await paystackRequest(secretKey, 'transaction/charge_authorization', {
        body: {
          authorization_code: String(method.snapshot.get('authorizationCode')),
          email: String(method.snapshot.get('email') || account.email || ''),
          amount: amountCents, currency: 'ZAR', reference: chargeReference,
          metadata: { purpose: 'konnector_monthly_payg', billingAccountId: accountId, month: cycleMonth },
        },
      });
      if (!isSuccessfulPaystackCharge(result, amountCents, chargeReference)) {
        await cycleRef.set({ status: 'requires_action', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        await markBillingAccountState(accountId, 'past_due');
        return;
      }
      await settleBillingInvoices(accountRef, cycleMonth, invoiceMonths, chargeReference, amountCents);
      await markBillingAccountState(accountId, 'active');
      return;
    } catch (error) {
      if (!(error instanceof PaystackRequestError) || error.httpStatus < 400 || error.httpStatus >= 500) {
        logger.warn('PAYG charge response is uncertain; it will be verified before retry', { accountId, month: cycleMonth });
        return;
      }
      logger.warn('PAYG card charge was declined', { accountId, month: cycleMonth, attempt: index + 1, httpStatus: error.httpStatus });
    }
  }
  await cycleRef.set({ status: 'failed', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  for (const invoice of unpaid) await invoice.ref.set({ status: 'failed', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await markBillingAccountState(accountId, 'past_due');
}

export const chargeMonthlyBillingAccounts = onSchedule(
  { region: 'europe-west1', schedule: '0 2 1 * *', timeZone: 'Africa/Johannesburg', retryCount: 3, maxInstances: 1, secrets: [KONNECTOR_SECRETS] },
  async () => {
    const secretKey = await getRuntimeSecret('PAYSTACK_SECRET_KEY');
    if (!secretKey) {
      logger.error('PAYG monthly billing skipped because the payment provider credential is not configured');
      throw new Error('PAYG payment provider credential is not configured');
    }
    const now = new Date();
    const currentMonth = monthWindowInSouthAfrica(now).month;
    const previousMonth = previousMonthWindowInSouthAfrica(now);
    const accounts = await db.collection('billing_accounts').where('billingEnabled', '==', true).get();
    for (const account of accounts.docs) {
      try {
        await chargeOneBillingAccount(account, secretKey, currentMonth, previousMonth);
      } catch (error) {
        logger.error('PAYG monthly billing account failed', {
          accountId: account.id, month: currentMonth,
          errorType: error instanceof Error ? error.name : 'UnknownError',
        });
      }
    }
  },
);

async function persistPartnerAddedEvent(event: ReturnType<typeof extractMetaChanges>[number]): Promise<void> {
  const info = extractPartnerAddedInfo(event.wabaId, event.field, event.value);
  const eventRef = db.doc(`meta_webhook_events/${event.id}`);
  const wabaTombstoneRef = db.doc(deletedWabaTombstonePath(event.wabaId));
  if (!info) {
    await db.runTransaction(async (transaction) => {
      const [existing, tombstone] = await Promise.all([transaction.get(eventRef), transaction.get(wabaTombstoneRef)]);
      if (existing.exists) return;
      if (tombstone.exists) {
        transaction.create(eventRef, {
          provider: 'whatsapp', field: event.field, state: 'deleted_waba_ignored',
          receivedAt: FieldValue.serverTimestamp(),
        });
        return;
      }
      transaction.create(eventRef, {
        provider: 'whatsapp', field: event.field, state: 'unassigned_review',
        receivedAt: FieldValue.serverTimestamp(),
      });
      transaction.create(db.doc(`meta_webhook_unassigned/${event.id}`), {
        provider: 'whatsapp', field: event.field, state: 'unassigned_review',
        receivedAt: FieldValue.serverTimestamp(),
        environmentClassification: 'unmatched_unverified',
        payload: event.value,
      });
    });
    return;
  }

  const wabaHash = safeMetaDocumentId(info.wabaId);
  const pendingRef = db.doc(`meta_hosted_onboarding_pending/${wabaHash}`);
  const claimRef = db.doc(`meta_hosted_onboarding_claims/${wabaHash}`);
  await db.runTransaction(async (transaction) => {
    const [seen, pending, claim, tombstone] = await Promise.all([
      transaction.get(eventRef), transaction.get(pendingRef), transaction.get(claimRef), transaction.get(wabaTombstoneRef),
    ]);
    if (seen.exists) return;
    if (tombstone.exists) transaction.delete(wabaTombstoneRef);
    const receivedAt = FieldValue.serverTimestamp();
    const existingOwnerBusinessId = pending.exists && typeof pending.data()?.ownerBusinessId === 'string'
      ? String(pending.data()?.ownerBusinessId)
      : null;
    const disposition = classifyPartnerAdded(claim.exists, existingOwnerBusinessId, info.ownerBusinessId);
    if (disposition === 'already_associated') {
      transaction.create(eventRef, {
        provider: 'whatsapp', field: 'account_update', wabaId: info.wabaId,
        ownerBusinessId: info.ownerBusinessId, state: 'already_associated', receivedAt,
      });
      return;
    }
    if (disposition === 'ownership_conflict_review') {
      transaction.create(eventRef, {
        provider: 'whatsapp', field: 'account_update', wabaId: info.wabaId,
        ownerBusinessId: info.ownerBusinessId, state: 'ownership_conflict_review', receivedAt,
      });
      transaction.create(db.doc(`meta_hosted_onboarding_conflicts/${event.id}`), {
        wabaId: info.wabaId, ownerBusinessId: info.ownerBusinessId,
        existingOwnerBusinessId: pending.data()?.ownerBusinessId || null,
        receivedAt, status: 'review_required',
      });
      return;
    }
    transaction.create(eventRef, {
      provider: 'whatsapp', field: 'account_update', wabaId: info.wabaId,
      ownerBusinessId: info.ownerBusinessId, state: 'pending_workspace_claim', receivedAt,
    });
    if (pending.exists) {
      transaction.update(pendingRef, { lastEventAt: receivedAt, lastEventId: event.id });
      return;
    }
    transaction.create(pendingRef, {
      provider: 'whatsapp', event: 'PARTNER_ADDED', wabaId: info.wabaId,
      ownerBusinessId: info.ownerBusinessId, state: 'awaiting_workspace_claim',
      status: 'awaiting_workspace_claim', eventId: event.id,
      receivedAt, lastEventAt: receivedAt,
    });
  });
}

async function resolveWebhookIntegration(
  event: ReturnType<typeof extractMetaChanges>[number],
  matchingIntegrations: FirebaseFirestore.QuerySnapshot<FirebaseFirestore.DocumentData>,
) {
  const configSnapshot = await db.doc(INTERNAL_META_TEST_CONFIG_PATH).get();
  const config = configSnapshot.data() || {};
  if (configSnapshot.exists && isCanonicalInternalMetaTestAsset(config, String(config.workspaceId || ''), INTERNAL_META_TEST_INTEGRATION_ID, event.wabaId, event.phoneNumberId)) {
    const paths = internalMetaTestDocumentPaths(String(config.workspaceId), INTERNAL_META_TEST_INTEGRATION_ID);
    const [workspaceSnapshot, integrationSnapshot, credentialsSnapshot] = await Promise.all([
      db.doc(`workspaces/${String(config.workspaceId)}`).get(),
      db.doc(paths.integration).get(),
      db.doc(paths.privateCredentials).get(),
    ]);
    if (!workspaceSnapshot.exists || !integrationSnapshot.exists || !credentialsSnapshot.exists) return null;
    const canonicalWorkspaceId = resolveInternalMetaWebhookTarget(
      config,
      { id: workspaceSnapshot.id, ...workspaceSnapshot.data() },
      integrationSnapshot.data() || {},
      credentialsSnapshot.data() || {},
      event,
    );
    if (!canonicalWorkspaceId) return null;
    return { doc: integrationSnapshot, workspaceId: canonicalWorkspaceId, isInternalMetaTest: true as const };
  }

  const activeMatches = matchingIntegrations.docs.filter((document) => document.get('status') === 'connected');
  if (activeMatches.length !== 1) return null;
  const integrationDoc = activeMatches[0];
  if (integrationDoc.id === INTERNAL_META_TEST_INTEGRATION_ID ||
      (integrationDoc.get('internalTestAccount') === true && integrationDoc.get('onboardingMethod') !== 'embedded_signup')) return null;
  return { doc: integrationDoc, workspaceId: integrationDoc.ref.parent.parent?.id || '', isInternalMetaTest: false as const };
}

async function processMetaTemplateStatusEvent(event: ReturnType<typeof extractMetaChanges>[number], correlationId: string): Promise<string> {
  const integrationSnapshot = await db.collectionGroup('integrations').where('wabaId', '==', event.wabaId).get();
  const candidates = integrationSnapshot.docs.filter((document) => document.get('provider') === 'whatsapp' && document.get('status') !== 'disconnected');
  const workspaceIdForWaba = uniqueMetaAssetWorkspace(candidates.map((document) => ({
    workspaceId: document.ref.parent.parent?.id || '', integrationId: document.id,
  })));
  const candidate = workspaceIdForWaba ? candidates[0] : null;
  const workspaceId = candidate?.ref.parent.parent?.id || '';
  const eventValue = event.value;
  const providerTemplateId = typeof eventValue.message_template_id === 'string'
    ? eventValue.message_template_id
    : typeof eventValue.template_id === 'string' ? eventValue.template_id : '';
  const name = typeof eventValue.message_template_name === 'string'
    ? eventValue.message_template_name
    : typeof eventValue.name === 'string' ? eventValue.name : '';
  const languageValue = eventValue.message_template_language ?? eventValue.language;
  const language = typeof languageValue === 'string'
    ? languageValue
    : languageValue && typeof languageValue === 'object' && typeof (languageValue as Record<string, unknown>).code === 'string'
      ? String((languageValue as Record<string, unknown>).code) : '';
  const providerStatus = typeof eventValue.event === 'string' ? eventValue.event : eventValue.status;
  const status = templateStatusFromProvider(providerStatus);
  const rejectionReason = status === 'REJECTED'
    ? sanitizeTemplateProviderText(eventValue.reason ?? eventValue.rejection_reason ?? eventValue.message)
    : '';
  const dedupeRef = db.doc(`meta_webhook_events/${event.id}`);

  if (!candidate || !workspaceId) {
    await db.runTransaction(async (transaction) => {
      const seen = await transaction.get(dedupeRef);
      if (seen.exists) return;
      transaction.create(dedupeRef, {
        provider: 'whatsapp', field: event.field, wabaId: event.wabaId, correlationId,
        receivedAt: FieldValue.serverTimestamp(), state: 'template_status_unassigned',
      });
      transaction.set(db.doc(`meta_webhook_unassigned/${event.id}`), {
        provider: 'whatsapp', field: event.field, wabaId: event.wabaId, correlationId,
        receivedAt: FieldValue.serverTimestamp(), state: 'template_status_unassigned', payload: eventValue,
      });
    });
    logger.warn('Meta template status could not be routed to one workspace.', {
      correlationId, wabaId: event.wabaId, candidateWorkspaceCount: new Set(candidates.map((item) => item.ref.parent.parent?.id || '').filter(Boolean)).size, candidateIntegrationCount: candidates.length,
    });
    return 'template_status_unassigned';
  }

  if (candidate.id === INTERNAL_META_TEST_INTEGRATION_ID) {
    const configSnapshot = await db.doc(INTERNAL_META_TEST_CONFIG_PATH).get();
    const config = configSnapshot.data() || {};
    if (!configSnapshot.exists || config.workspaceId !== workspaceId || config.integrationId !== candidate.id || config.wabaId !== event.wabaId) {
      await db.runTransaction(async (transaction) => {
        const seen = await transaction.get(dedupeRef);
        if (!seen.exists) transaction.create(dedupeRef, { provider: 'whatsapp', field: event.field, wabaId: event.wabaId, correlationId, receivedAt: FieldValue.serverTimestamp(), state: 'internal_template_binding_unverified' });
      });
      logger.warn('Internal Meta template status did not match the canonical verified binding.', { correlationId, workspaceId });
      return 'internal_template_binding_unverified';
    }
  }

  const templateSnapshot = await db.collection(`workspaces/${workspaceId}/templates`).get();
  const matchingTemplates = templateSnapshot.docs.filter((document) => document.get('source') === 'meta' && document.get('wabaId') === event.wabaId && (
    (providerTemplateId && document.get('providerTemplateId') === providerTemplateId) ||
    (!providerTemplateId && name && language && document.get('name') === name && document.get('language') === language)
  ));
  const selected = matchingTemplates.length === 1 ? matchingTemplates[0] : null;
  if (!selected) {
    await db.runTransaction(async (transaction) => {
      const seen = await transaction.get(dedupeRef);
      if (!seen.exists) transaction.create(dedupeRef, {
        provider: 'whatsapp', field: event.field, wabaId: event.wabaId, correlationId,
        workspaceId, integrationId: candidate.id, receivedAt: FieldValue.serverTimestamp(),
        state: 'template_status_record_missing',
      });
    });
    logger.warn('Meta template status had no unique synchronized template record.', {
      correlationId, workspaceId, integrationId: candidate.id, templateMatched: matchingTemplates.length,
    });
    return 'template_status_record_missing';
  }

  await db.runTransaction(async (transaction) => {
    const seen = await transaction.get(dedupeRef);
    if (seen.exists) return;
    const templateRef = db.doc(`workspaces/${workspaceId}/templates/${selected.id}`);
    const current = await transaction.get(templateRef);
    if (!current.exists || current.get('wabaId') !== event.wabaId) {
      transaction.create(dedupeRef, { provider: 'whatsapp', field: event.field, wabaId: event.wabaId, workspaceId, correlationId, receivedAt: FieldValue.serverTimestamp(), state: 'template_record_changed' });
      return;
    }
    transaction.create(dedupeRef, {
      provider: 'whatsapp', field: event.field, wabaId: event.wabaId, workspaceId,
      integrationId: candidate.id, templateId: selected.id, correlationId,
      receivedAt: FieldValue.serverTimestamp(), state: 'template_status_applied',
    });
    transaction.set(templateRef, {
      status,
      providerApprovalStatus: String(providerStatus || status).slice(0, 32),
      rejectionReason,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    const auditId = `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    transaction.create(db.doc(`workspaces/${workspaceId}/audit_logs/${auditId}`), {
      id: auditId, workspaceId, actorUid: 'meta_webhook', actorName: 'Meta', action: 'template.status_updated',
      resourceType: 'template', resourceId: selected.id,
      summary: `Meta set ${selected.get('name')} (${selected.get('language')}) to ${status}${rejectionReason ? `: ${rejectionReason}` : ''}`.slice(0, 300),
      createdAt: FieldValue.serverTimestamp(),
    });
  });
  logger.info('Meta template status update processed.', { correlationId, workspaceId, integrationId: candidate.id, templateId: selected.id, status });
  return 'template_status_applied';
}

async function resolveCoexistenceWebhookTarget(event: ReturnType<typeof extractMetaChanges>[number]) {
  if (!event.phoneNumberId) return null;
  const snapshot = await db.collectionGroup('integrations').where('provider', '==', 'whatsapp')
    .where('wabaId', '==', event.wabaId).where('phoneNumberId', '==', event.phoneNumberId).limit(20).get();
  const matches = snapshot.docs.filter((document) => document.get('status') === 'connected' && document.get('connectionMethod') === 'whatsapp_business_app_coexistence');
  if (matches.length !== 1) return null;
  const integrationDoc = matches[0];
  return { doc: integrationDoc, workspaceId: integrationDoc.ref.parent.parent?.id || '' };
}

async function claimCoexistenceWebhookEvent(event: ReturnType<typeof extractMetaChanges>[number], workspaceId: string, integrationId: string): Promise<'claimed' | 'complete'> {
  const ref = db.doc(`meta_webhook_events/${event.id}`);
  let completed = false;
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (snapshot.exists && snapshot.get('state') === 'coexistence_processed') { completed = true; return; }
    const base = {
      provider: 'whatsapp', field: event.field, wabaId: event.wabaId, phoneNumberId: event.phoneNumberId,
      workspaceId, integrationId, receivedAt: snapshot.exists ? snapshot.get('receivedAt') : FieldValue.serverTimestamp(),
      state: 'coexistence_processing',
    };
    if (snapshot.exists) transaction.set(ref, { ...base, lastAttemptAt: FieldValue.serverTimestamp() }, { merge: true });
    else transaction.create(ref, base);
  });
  return completed ? 'complete' : 'claimed';
}

async function markCoexistenceWebhookProcessed(event: ReturnType<typeof extractMetaChanges>[number], workspaceId: string, integrationId: string, summary: Record<string, unknown>) {
  const received = db.doc(`meta_webhook_events/${event.id}`);
  const workspaceEvent = db.doc(`workspaces/${workspaceId}/meta_webhook_events/${event.id}`);
  const batch = db.batch();
  batch.set(received, { state: 'coexistence_processed', ...summary, processedAt: FieldValue.serverTimestamp() }, { merge: true });
  batch.set(workspaceEvent, {
    provider: 'whatsapp', field: event.field, wabaId: event.wabaId, phoneNumberId: event.phoneNumberId,
    workspaceId, integrationId, state: 'routed', ...summary, receivedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  await batch.commit();
}

async function processCoexistenceContactSync(event: ReturnType<typeof extractMetaChanges>[number], correlationId: string): Promise<string> {
  const target = await resolveCoexistenceWebhookTarget(event);
  if (!target?.workspaceId || !target.doc.exists) return 'coexistence_contact_unassigned';
  const integrationId = target.doc.id;
  const consentRecorded = target.doc.get('contactsSyncConsentConfirmedAt');
  if (!consentRecorded) {
    await markCoexistenceWebhookProcessed(event, target.workspaceId, integrationId, { contactCount: 0, outcome: 'contact_sync_not_requested' });
    return 'contact_sync_not_requested';
  }
  if (await claimCoexistenceWebhookEvent(event, target.workspaceId, integrationId) === 'complete') return 'duplicate';
  const entries = Array.isArray(event.value.state_sync) ? event.value.state_sync : [];
  const operations: Array<{ ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }> = [];
  for (const item of entries) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    if (row.type !== 'contact') continue;
    const contact = row.contact && typeof row.contact === 'object' ? row.contact as Record<string, unknown> : {};
    const phoneRaw = typeof contact.phone_number === 'string' ? contact.phone_number : '';
    const phone = normalizeMetaPhone(phoneRaw);
    const userId = typeof contact.user_id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(contact.user_id) ? contact.user_id : '';
    if (!phone && !userId) continue;
    const contactId = phone
      ? `meta_${crypto.createHash('sha256').update(phone).digest('hex').slice(0, 24)}`
      : `meta_bsuid_${crypto.createHash('sha256').update(userId).digest('hex').slice(0, 24)}`;
    const action = row.action === 'remove' ? 'removed' : 'active';
    const name = typeof contact.full_name === 'string' && contact.full_name.trim()
      ? contact.full_name.trim().slice(0, 120)
      : typeof contact.username === 'string' && contact.username.trim() ? contact.username.trim().slice(0, 120) : '';
    operations.push({
      ref: db.doc(`workspaces/${target.workspaceId}/contacts/${contactId}`),
      data: {
        id: contactId, workspaceId: target.workspaceId,
        ...(phone ? { phone } : {}), ...(userId ? { businessScopedUserId: userId } : {}), ...(name ? { name } : {}),
        whatsappAppContactStatus: action, whatsappAppContactSyncedAt: FieldValue.serverTimestamp(),
        whatsappAppContactSource: 'meta_smb_app_state_sync', updatedAt: FieldValue.serverTimestamp(),
      },
    });
  }
  for (let offset = 0; offset < operations.length; offset += 400) {
    const batch = db.batch();
    for (const operation of operations.slice(offset, offset + 400)) batch.set(operation.ref, operation.data, { merge: true });
    await batch.commit();
  }
  const status = String(target.doc.get('coexistenceContactsSyncStatus') || 'not_requested');
  if (status === 'requesting' || status === 'requested') {
    await target.doc.ref.update({ coexistenceContactsSyncStatus: 'synchronized', coexistenceContactsSyncUpdatedAt: FieldValue.serverTimestamp() });
  }
  await markCoexistenceWebhookProcessed(event, target.workspaceId, integrationId, { contactCount: operations.length });
  logger.info('Meta Coexistence contact state sync processed.', { correlationId, workspaceId: target.workspaceId, integrationId, contactCount: operations.length });
  return 'coexistence_contacts_synchronized';
}

async function processCoexistenceHistory(event: ReturnType<typeof extractMetaChanges>[number], correlationId: string): Promise<string> {
  const target = await resolveCoexistenceWebhookTarget(event);
  if (!target?.workspaceId || !target.doc.exists) return 'coexistence_history_unassigned';
  const integration = target.doc.data() || {};
  const integrationId = target.doc.id;
  if (!integration.historySyncConsentConfirmedAt) {
    await markCoexistenceWebhookProcessed(event, target.workspaceId, integrationId, { historyCount: 0, outcome: 'history_sync_not_requested' });
    return 'history_sync_not_requested';
  }
  if (await claimCoexistenceWebhookEvent(event, target.workspaceId, integrationId) === 'complete') return 'duplicate';
  const historyItems = Array.isArray(event.value.history) ? event.value.history : [];
  const errors = [
    ...(Array.isArray(event.value.errors) ? event.value.errors : []),
    ...historyItems.flatMap((item) => item && typeof item === 'object' && Array.isArray((item as Record<string, unknown>).errors) ? (item as Record<string, unknown>).errors as unknown[] : []),
  ];
  if (errors.length > 0) {
    const declined = errors.some((item) => item && typeof item === 'object' && Number((item as Record<string, unknown>).code) === 2593109);
    await target.doc.ref.update({ coexistenceHistorySyncStatus: declined ? 'not_shared' : 'action_required', coexistenceHistorySyncUpdatedAt: FieldValue.serverTimestamp() });
    await markCoexistenceWebhookProcessed(event, target.workspaceId, integrationId, { historyCount: 0, outcome: declined ? 'history_not_shared' : 'history_sync_error' });
    return declined ? 'history_not_shared' : 'history_sync_error';
  }
  const businessPhone = normalizeMetaPhone(String(event.value.metadata && typeof event.value.metadata === 'object' ? (event.value.metadata as Record<string, unknown>).display_phone_number || integration.displayPhoneNumber || '' : integration.displayPhoneNumber || ''));
  const parsed = routedMessagesFromMetaChange('history', event.value, businessPhone);
  const contactGroups = new Map<string, { contactId: string; phone?: string; userId?: string; displayName?: string; conversationId: string; latestAt: Date; latestPreview: string; messages: typeof parsed }>();
  for (const route of parsed) {
    const timestamp = parseMetaMessageTimestamp(route.message.timestamp);
    if (!timestamp) continue;
    const phone = route.contactPhone ? normalizeMetaPhone(route.contactPhone) || undefined : undefined;
    const userId = route.contactUserId;
    if (!phone && !userId) continue;
    const contactId = phone
      ? `meta_${crypto.createHash('sha256').update(phone).digest('hex').slice(0, 24)}`
      : `meta_bsuid_${crypto.createHash('sha256').update(String(userId)).digest('hex').slice(0, 24)}`;
    const conversationId = `conv_${crypto.createHash('sha256').update(`${integrationId}:${contactId}`).digest('hex').slice(0, 32)}`;
    const textObject = route.message.text && typeof route.message.text === 'object' ? route.message.text as Record<string, unknown> : {};
    const preview = typeof textObject.body === 'string' ? textObject.body.slice(0, 120) : `[${String(route.message.type || 'message')}]`;
    const existing = contactGroups.get(contactId);
    if (existing) {
      existing.messages.push(route);
      if (!existing.displayName && route.contactName) existing.displayName = route.contactName;
      if (timestamp > existing.latestAt) { existing.latestAt = timestamp; existing.latestPreview = preview; }
    } else {
      const threadContextName = route.contactName || '';
      contactGroups.set(contactId, { contactId, phone, userId, ...(threadContextName ? { displayName: threadContextName } : {}), conversationId, latestAt: timestamp, latestPreview: preview, messages: [route] });
    }
  }
  const contactData = [...contactGroups.values()].map((group) => ({
    ref: db.doc(`workspaces/${target.workspaceId}/contacts/${group.contactId}`),
    data: {
      id: group.contactId, workspaceId: target.workspaceId,
      ...(group.phone ? { phone: group.phone } : {}), ...(group.userId ? { businessScopedUserId: group.userId } : {}),
      ...(group.displayName ? { name: group.displayName } : {}),
      whatsappAppContactSource: 'meta_history', whatsappAppContactStatus: 'active', updatedAt: FieldValue.serverTimestamp(),
    },
  }));
  for (let offset = 0; offset < contactData.length; offset += 400) {
    const batch = db.batch();
    for (const item of contactData.slice(offset, offset + 400)) batch.set(item.ref, item.data, { merge: true });
    await batch.commit();
  }
  let messageCount = 0;
  const allRoutes = [...contactGroups.values()].flatMap((group) => group.messages.map((route) => ({ group, route })));
  for (let offset = 0; offset < allRoutes.length; offset += 120) {
    const chunk = allRoutes.slice(offset, offset + 120);
    const messageRefs = chunk.map(({ route }) => db.doc(`workspaces/${target.workspaceId}/messages/${String(route.message.id)}`));
    const existingMessages = await db.getAll(...messageRefs);
    const batch = db.batch();
    chunk.forEach(({ group, route }, index) => {
      // A live Cloud API message may already be present and billable. Preserve its original origin and billing attribution.
      if (existingMessages[index].exists) return;
      const timestamp = parseMetaMessageTimestamp(route.message.timestamp);
      if (!timestamp) return;
      const type = typeof route.message.type === 'string' ? route.message.type : 'unknown';
      const textObject = route.message.text && typeof route.message.text === 'object' ? route.message.text as Record<string, unknown> : {};
      const mediaObject = route.message[type] && typeof route.message[type] === 'object' ? route.message[type] as Record<string, unknown> : {};
      const messageId = String(route.message.id);
      const status = route.historyStatus && ['sent', 'delivered', 'read', 'failed'].includes(route.historyStatus)
        ? route.historyStatus : route.direction === 'outbound' ? 'sent' : 'delivered';
      const record = {
        id: messageId, workspaceId: target.workspaceId, integrationId, conversationId: group.conversationId,
        direction: route.direction, type, ...(typeof textObject.body === 'string' ? { text: textObject.body } : {}),
        ...(typeof mediaObject.id === 'string' ? { mediaId: mediaObject.id } : {}),
        from: route.direction === 'inbound' ? group.phone || '' : String(integration.displayPhoneNumber || ''),
        ...(route.direction === 'outbound' && group.phone ? { to: group.phone } : {}),
        status, providerMessageId: messageId, origin: 'whatsapp_business_app_history', billable: false,
        isSimulated: false, createdAt: timestamp,
      };
      batch.set(messageRefs[index], record, { merge: true });
      batch.set(db.doc(`workspaces/${target.workspaceId}/conversations/${group.conversationId}/messages/${messageId}`), record, { merge: true });
      messageCount += 1;
    });
    await batch.commit();
  }
  const conversationRefs = [...contactGroups.values()].map((group) => db.doc(`workspaces/${target.workspaceId}/conversations/${group.conversationId}`));
  const existingConversations = conversationRefs.length ? await db.getAll(...conversationRefs) : [];
  for (let offset = 0; offset < contactGroups.size; offset += 400) {
    const conversationBatch = db.batch();
    const groups = [...contactGroups.values()].slice(offset, offset + 400);
    groups.forEach((group, localIndex) => {
      const index = offset + localIndex;
      const existing = existingConversations[index];
      const currentLatest = timestampToMillis(existing?.get('lastMessageAt'));
      const isNewest = currentLatest === null || group.latestAt.getTime() > currentLatest;
      conversationBatch.set(conversationRefs[index], {
        id: group.conversationId, workspaceId: target.workspaceId, integrationId, contactId: group.contactId,
        ...(group.phone ? { contactPhone: group.phone } : {}), ...(group.displayName ? { contactName: group.displayName } : {}),
        status: String(existing?.get('status') || 'open'),
        ...(isNewest ? { lastMessageAt: group.latestAt, lastMessagePreview: group.latestPreview } : {}),
        historyImportedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    });
    if (groups.length) await conversationBatch.commit();
  }
  const progress = historyItems.reduce((max, item) => item && typeof item === 'object' && item.metadata && typeof item.metadata === 'object'
    ? Math.max(max, Number((item.metadata as Record<string, unknown>).progress || 0)) : max, 0);
  const phase = historyItems.reduce((max, item) => item && typeof item === 'object' && item.metadata && typeof item.metadata === 'object'
    ? Math.max(max, Number((item.metadata as Record<string, unknown>).phase || 0)) : max, 0);
  const nextStatus = progress >= 100 ? 'synchronized' : 'in_progress';
  await target.doc.ref.update({ coexistenceHistorySyncStatus: nextStatus, coexistenceHistorySyncProgress: Math.max(Number(integration.coexistenceHistorySyncProgress || 0), progress), coexistenceHistorySyncPhase: phase, coexistenceHistorySyncUpdatedAt: FieldValue.serverTimestamp() });
  await markCoexistenceWebhookProcessed(event, target.workspaceId, integrationId, { historyCount: messageCount, progress, phase });
  logger.info('Meta Coexistence history webhook processed.', { correlationId, workspaceId: target.workspaceId, integrationId, historyCount: messageCount, progress, phase });
  return 'coexistence_history_processed';
}

async function processMetaEvent(event: ReturnType<typeof extractMetaChanges>[number]): Promise<string> {
  const correlationId = metaWebhookCorrelationId(event.id);
  if (event.field === 'message_template_status_update') {
    return processMetaTemplateStatusEvent(event, correlationId);
  }
  if (event.field === 'account_update' && event.value.event === 'PARTNER_ADDED') {
    await persistPartnerAddedEvent(event);
    logger.info('Meta webhook account update processed.', { correlationId, outcome: 'partner_added' });
    return 'partner_added';
  }
  if (event.field === 'smb_app_state_sync') return processCoexistenceContactSync(event, correlationId);
  if (event.field === 'history') return processCoexistenceHistory(event, correlationId);

  const dedupeRef = db.doc(`meta_webhook_events/${event.id}`);
  const integrationQuery = await db.collectionGroup('integrations')
    .where('provider', '==', 'whatsapp')
    .where('wabaId', '==', event.wabaId)
    .where('phoneNumberId', '==', event.phoneNumberId)
    .limit(20)
    .get();

  const resolvedIntegration = await resolveWebhookIntegration(event, integrationQuery);
  const integrationDoc = resolvedIntegration?.doc || null;
  const integration = integrationDoc?.data();
  const workspaceId = resolvedIntegration?.workspaceId || '';
  const isInternalMetaTest = resolvedIntegration?.isInternalMetaTest === true;
  logger.info('Meta webhook integration resolved.', {
    correlationId,
    integrationMatched: Boolean(integrationDoc),
    internalMetaTest: isInternalMetaTest,
    matchingIntegrationCount: integrationQuery.size,
    field: event.field,
  });
  const messages = routedMessagesFromMetaChange(event.field, event.value, integration?.displayPhoneNumber);
  const statuses = event.field === 'messages' && Array.isArray(event.value.statuses) ? event.value.statuses : [];
  const routedMessages = workspaceId && integrationDoc ? await Promise.all(messages.map(async (messageValue) => {
    const { message } = messageValue;
    const timestamp = parseMetaMessageTimestamp(message.timestamp);
    if (!timestamp) {
      logger.warn('Meta inbound message skipped because its provider timestamp is invalid.', { correlationId, field: event.field });
      return null;
    }
    const normalizedPhone = messageValue.contactPhone ? normalizeMetaPhone(messageValue.contactPhone) : null;
    const contactVariants = normalizedPhone ? metaPhoneLookupVariants(normalizedPhone) : [];
    const contactQuery = contactVariants.length ? await db.collection(`workspaces/${workspaceId}/contacts`)
      .where('phone', 'in', contactVariants).limit(25).get() : null;
    const contactCandidates = (contactQuery?.docs || []).map((snapshot) => ({
      id: snapshot.id,
      phone: snapshot.get('phone'),
      name: snapshot.get('name'),
      updatedAt: snapshot.get('updatedAt'),
    }));
    const normalizedContactId = normalizedPhone
      ? `meta_${crypto.createHash('sha256').update(normalizedPhone).digest('hex').slice(0, 24)}`
      : `meta_bsuid_${crypto.createHash('sha256').update(String(messageValue.contactUserId)).digest('hex').slice(0, 24)}`;
    const legacyContactId = normalizedPhone ? `meta_${crypto.createHash('sha256').update(messageValue.contactPhone || '').digest('hex').slice(0, 24)}` : normalizedContactId;
    const contactIdsForThreadLookup = [...new Set([
      ...contactCandidates.map((contact) => contact.id),
      normalizedContactId,
      legacyContactId,
    ])].slice(0, 30);
    const conversationQuery = await db.collection(`workspaces/${workspaceId}/conversations`)
      .where('contactId', 'in', contactIdsForThreadLookup).limit(50).get();
    const existingConversation = findMetaConversation(conversationQuery.docs.map((snapshot) => ({
      id: snapshot.id,
      integrationId: snapshot.get('integrationId'),
      contactId: snapshot.get('contactId'),
      status: snapshot.get('status'),
      lastMessageAt: snapshot.get('lastMessageAt'),
      updatedAt: snapshot.get('updatedAt'),
    })), String(integration?.id || integrationDoc.id));
    const existingContact = normalizedPhone ? findMetaContactByPhone(contactCandidates, normalizedPhone, typeof existingConversation?.contactId === 'string' ? existingConversation.contactId : undefined) : undefined;
    const contactId = typeof existingConversation?.contactId === 'string'
      ? existingConversation.contactId
      : existingContact?.id || normalizedContactId;
    const conversationId = existingConversation?.id
      || `conv_${crypto.createHash('sha256').update(`${integrationDoc.id}:${contactId}`).digest('hex').slice(0, 32)}`;
    return { ...messageValue, timestamp, normalizedPhone: normalizedPhone || '', existingContact, contactId, conversationId, existingConversation };
  })) : [];
  const statusQueries = workspaceId ? await Promise.all(statuses.map(async (statusValue) => {
    if (!statusValue || typeof statusValue !== 'object') return null;
    const status = statusValue as Record<string, unknown>;
    if (typeof status.id !== 'string' || !['sent', 'delivered', 'read', 'failed'].includes(String(status.status))) return null;
    const query = await db.collection(`workspaces/${workspaceId}/messages`)
      .where('providerMessageId', '==', status.id).limit(1).get();
    const messageSnapshot = query.empty ? null : query.docs[0];
    const conversationId = messageSnapshot?.get('conversationId');
    const nestedRef = typeof conversationId === 'string'
      ? db.doc(`workspaces/${workspaceId}/conversations/${conversationId}/messages/${messageSnapshot!.id}`)
      : null;
    return { id: status.id, status: String(status.status), direction: String(messageSnapshot?.get('direction') || ''), ref: messageSnapshot?.ref || null, nestedRef };
  })) : [];
  const conversationRefs = new Map<string, FirebaseFirestore.DocumentReference>();
  for (const routedMessage of routedMessages) {
    if (routedMessage) {
      conversationRefs.set(routedMessage.conversationId, db.doc(`workspaces/${workspaceId}/conversations/${routedMessage.conversationId}`));
    }
  }
  let eventWasProcessed = false;
  let processingOutcome = 'routed';
  await db.runTransaction(async (transaction) => {
    processingOutcome = 'routed';
    const seen = await transaction.get(dedupeRef);
    if (seen.exists) {
      processingOutcome = 'duplicate';
      return;
    }
    eventWasProcessed = true;
    const routedWorkspace = integrationDoc && workspaceId
      ? await transaction.get(db.doc(`workspaces/${workspaceId}`))
      : null;
    const workspaceDeleting = Boolean(routedWorkspace?.exists && routedWorkspace.data()?.deletionStatus === 'deletion_requested');
    const deletedWaba = !integrationDoc
      ? await transaction.get(db.doc(deletedWabaTombstonePath(event.wabaId)))
      : null;
    const isInternalMetaTest = resolvedIntegration?.isInternalMetaTest === true;
    const internalTestConfig = isInternalMetaTest ? await transaction.get(db.doc(INTERNAL_META_TEST_CONFIG_PATH)) : null;
    const conversationSnapshots = new Map<string, FirebaseFirestore.DocumentSnapshot>();
    for (const [conversationId, conversationRef] of conversationRefs) {
      conversationSnapshots.set(conversationId, await transaction.get(conversationRef));
    }
    const messageSnapshots = new Map<string, FirebaseFirestore.DocumentSnapshot>();
    for (const routedMessage of routedMessages) {
      if (!routedMessage) continue;
      const id = String(routedMessage.message.id);
      messageSnapshots.set(id, await transaction.get(db.doc(`workspaces/${workspaceId}/messages/${id}`)));
    }
    const automationSnapshot = workspaceId && integrationDoc && event.field === 'messages' && routedMessages.length > 0
      ? await transaction.get(db.collection(`workspaces/${workspaceId}/automations`).where('enabled', '==', true).limit(100))
      : null;
    const orderedReplyRules = (automationSnapshot?.docs || [])
      .map((snapshot): Record<string, unknown> => ({ ...snapshot.data(), id: snapshot.id }))
      .filter((rule) => isConfiguredWhatsAppReplyRule(rule))
      .sort((left, right) => Number(left.priority || 100) - Number(right.priority || 100) ||
        (timestampToMillis(left.createdAt) || 0) - (timestampToMillis(right.createdAt) || 0) || String(left.id).localeCompare(String(right.id)));
    const selectedReplyRuleByMessage = new Map<string, string>();
    for (const routedMessage of routedMessages) {
      if (!routedMessage || routedMessage.direction !== 'inbound' || routedMessage.origin !== 'cloud_api' || routedMessage.message.type !== 'text') continue;
      const textValue = routedMessage.message.text && typeof routedMessage.message.text === 'object'
        ? String((routedMessage.message.text as Record<string, unknown>).body || '')
        : '';
      const matchingRule = orderedReplyRules.find((rule) => matchesWhatsAppReplyRule(rule, textValue));
      if (matchingRule) selectedReplyRuleByMessage.set(String(routedMessage.message.id), String(matchingRule.id));
    }
    const automationRunSnapshots = new Map<string, { ref: FirebaseFirestore.DocumentReference; snapshot: FirebaseFirestore.DocumentSnapshot }>();
    for (const routedMessage of routedMessages) {
      if (!routedMessage) continue;
      const messageId = String(routedMessage.message.id);
      const automationId = selectedReplyRuleByMessage.get(messageId);
      if (!automationId) continue;
      const runId = whatsappAutomationRunId(String(workspaceId), automationId, messageId);
      const ref = db.doc(`workspaces/${workspaceId}/automations/${automationId}/runs/${runId}`);
      automationRunSnapshots.set(messageId, { ref, snapshot: await transaction.get(ref) });
    }
    const deletedTenantEvent = Boolean(deletedWaba?.exists);
    const eventData = {
      provider: 'whatsapp',
      field: event.field,
      wabaId: event.wabaId,
      phoneNumberId: event.phoneNumberId,
      correlationId,
      receivedAt: FieldValue.serverTimestamp(),
      state: workspaceDeleting ? 'tenant_deletion_in_progress' : deletedTenantEvent ? 'deleted_waba_ignored' : integrationDoc ? 'routed' : 'unassigned',
    };
    transaction.create(dedupeRef, eventData);

    if (workspaceDeleting) {
      processingOutcome = 'tenant_deletion_in_progress';
      return;
    }
    if (deletedTenantEvent) {
      processingOutcome = 'deleted_waba_ignored';
      return;
    }

    if (!integrationDoc) {
      processingOutcome = 'unassigned_integration';
      const testRef = db.doc(`meta_webhook_unassigned/${event.id}`);
      transaction.set(testRef, {
        ...eventData,
        environmentClassification: 'unmatched_unverified',
        payload: event.value,
      });
      return;
    }

    if (!workspaceId || !integrationDoc || !integration || integration.status === 'disconnected') {
      processingOutcome = 'inactive_integration';
      transaction.set(db.doc(`meta_webhook_unassigned/${event.id}`), {
        ...eventData,
        state: 'inactive_integration',
        environmentClassification: 'unmatched_unverified',
        payload: event.value,
      });
      return;
    }

    const workspaceEventRef = db.doc(`workspaces/${workspaceId}/meta_webhook_events/${event.id}`);
    transaction.set(workspaceEventRef, {
      ...eventData,
      workspaceId,
      integrationId: integration.id || integrationDoc.id,
      payload: event.value,
      environmentClassification: 'routed_unverified',
    });

    for (const statusUpdate of statusQueries) {
      if (statusUpdate?.ref) {
        transaction.set(statusUpdate.ref, {
          status: statusUpdate.status,
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        if (statusUpdate.nestedRef) transaction.set(statusUpdate.nestedRef, {
          status: statusUpdate.status,
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
    }
    const latestMessageAtByConversation = new Map<string, number | null>();
    const latestInboundAtByConversation = new Map<string, unknown>();
    for (const routedMessage of routedMessages) {
      if (!routedMessage) continue;
      const { message, timestamp, normalizedPhone, existingContact, contactId, conversationId, direction, origin, billable } = routedMessage;
      const messageId = String(message.id);
      const existingMessage = messageSnapshots.get(messageId);
      // Meta can echo an app message after the Cloud API has already stored the
      // same provider id. Preserve that first record's Cloud API billing origin.
      if (origin === 'whatsapp_business_app' && existingMessage?.exists &&
          existingMessage.get('origin') === 'cloud_api' && existingMessage.get('billable') !== false) continue;
      const messageRef = db.doc(`workspaces/${workspaceId}/messages/${message.id}`);
      const contactRef = db.doc(`workspaces/${workspaceId}/contacts/${contactId}`);
      const contactValues = Array.isArray(event.value.contacts) ? event.value.contacts : [];
      const contactMatch = contactValues.find((candidate) => candidate && typeof candidate === 'object' &&
        normalizeMetaPhone(String((candidate as Record<string, unknown>).wa_id || '')) === normalizedPhone) as Record<string, unknown> | undefined;
      const profile = contactMatch?.profile && typeof contactMatch.profile === 'object'
        ? contactMatch.profile as Record<string, unknown>
        : {};
      const contactName = typeof routedMessage.contactName === 'string' && routedMessage.contactName.trim()
        ? routedMessage.contactName.trim()
        : typeof profile.name === 'string' && profile.name.trim()
        ? profile.name.trim()
        : typeof existingContact?.name === 'string' && existingContact.name.trim()
          ? existingContact.name.trim()
          : normalizedPhone;
      const textObject = message.text && typeof message.text === 'object' ? message.text as Record<string, unknown> : {};
      const mediaObject = message[typeof message.type === 'string' ? message.type : ''] && typeof message[typeof message.type === 'string' ? message.type : ''] === 'object'
        ? message[typeof message.type === 'string' ? message.type : ''] as Record<string, unknown>
        : {};
      const conversationRef = db.doc(`workspaces/${workspaceId}/conversations/${conversationId}`);
      const conversationSnapshot = conversationSnapshots.get(conversationId);
      const nestedMessageRef = conversationRef.collection('messages').doc(messageId);
      const preview = typeof textObject.body === 'string'
        ? textObject.body.slice(0, 120)
        : `[${typeof message.type === 'string' ? message.type : 'message'}]`;
      const currentLastMessageAt = latestMessageAtByConversation.has(conversationId)
        ? latestMessageAtByConversation.get(conversationId) ?? null
        : timestampToMillis(conversationSnapshot?.get('lastMessageAt'));
      const isNewestMessage = currentLastMessageAt === null || timestamp.getTime() > currentLastMessageAt;
      if (isNewestMessage) latestMessageAtByConversation.set(conversationId, timestamp.getTime());
      else if (!latestMessageAtByConversation.has(conversationId)) latestMessageAtByConversation.set(conversationId, currentLastMessageAt);
      transaction.set(contactRef, {
        id: contactId,
        workspaceId,
        name: contactName,
        ...(normalizedPhone ? { phone: normalizedPhone } : {}),
        ...(routedMessage.contactUserId ? { businessScopedUserId: routedMessage.contactUserId } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      const inboundCloudApi = direction === 'inbound' && origin === 'cloud_api';
      let windowUpdate: ReturnType<typeof nextCustomerServiceWindow> = null;
      if (inboundCloudApi) {
        const previousLastInboundAt = latestInboundAtByConversation.has(conversationId)
          ? latestInboundAtByConversation.get(conversationId)
          : conversationSnapshot?.get('lastInboundAt');
        windowUpdate = nextCustomerServiceWindow('inbound', previousLastInboundAt, timestamp);
        if (windowUpdate) latestInboundAtByConversation.set(conversationId, windowUpdate.lastInboundAt);
      }
      const messageRecord = {
        id: messageId,
        workspaceId,
        integrationId: integration.id || integrationDoc.id,
        conversationId,
        direction,
        origin,
        billable,
        type: typeof message.type === 'string' ? message.type : 'unknown',
        text: typeof textObject.body === 'string' ? textObject.body : undefined,
        ...(typeof mediaObject.id === 'string' ? { mediaId: mediaObject.id } : {}),
        ...(typeof mediaObject.mime_type === 'string' ? { mediaMimeType: mediaObject.mime_type } : {}),
        ...(typeof mediaObject.filename === 'string' ? { mediaFileName: mediaObject.filename.slice(0, 128) } : {}),
        ...(direction === 'inbound' ? { from: normalizedPhone || String(message.from || '') } : { from: String(integration?.displayPhoneNumber || ''), ...(normalizedPhone ? { to: normalizedPhone } : {}) }),
        status: direction === 'inbound' ? 'delivered' : 'sent',
        providerMessageId: message.id,
        webhookCorrelationId: correlationId,
        isSimulated: false,
        createdAt: timestamp,
      };
      transaction.set(messageRef, messageRecord, { merge: true });
      transaction.set(nestedMessageRef, messageRecord, { merge: true });
      transaction.set(conversationRef, {
        id: conversationId,
        workspaceId,
        integrationId: integration.id || integrationDoc.id,
        contactId,
        contactName,
        contactPhone: normalizedPhone,
        status: 'open',
        ...(direction === 'inbound' ? { unreadCount: FieldValue.increment(1) } : {}),
        ...(isNewestMessage ? { lastMessagePreview: preview, lastMessageAt: timestamp } : {}),
        ...(windowUpdate ? { lastInboundAt: windowUpdate.lastInboundAt, customerServiceWindowExpiresAt: windowUpdate.customerServiceWindowExpiresAt } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      const automationId = inboundCloudApi ? selectedReplyRuleByMessage.get(messageId) : undefined;
      const automationRun = automationRunSnapshots.get(messageId);
      if (automationId && automationRun && !automationRun.snapshot.exists) {
        const runId = whatsappAutomationRunId(workspaceId, automationId, messageId);
        transaction.create(automationRun.ref, {
          id: runId,
          workspaceId,
          automationId,
          integrationId: integration.id || integrationDoc.id,
          conversationId,
          inboundMessageId: messageId,
          state: 'queued',
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }
    if (internalTestConfig?.exists && internalTestConfig.get('workspaceId') === workspaceId && internalTestConfig.get('integrationId') === integrationDoc?.id) {
      const internalUpdates: Record<string, unknown> = { lastIncomingWebhookAt: new Date().toISOString() };
      if (event.field === 'messages' && messages.length > 0) internalUpdates.lastIncomingWebhookEvent = 'message.received';
      else if (event.field === 'smb_message_echoes' && routedMessages.length > 0) internalUpdates.lastIncomingWebhookEvent = 'message.mobile_app_echo';
      else if (statuses.length > 0) internalUpdates.lastIncomingWebhookEvent = 'message.status';
      const latestOutboundStatus = [...statusQueries].reverse().find((item) => item?.ref && item.direction === 'outbound');
      if (latestOutboundStatus) internalUpdates.lastOutgoingMessageStatus = latestOutboundStatus.status;
      transaction.set(internalTestConfig.ref, { ...internalUpdates, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
  });
  if (!eventWasProcessed) {
    logger.info('Meta webhook duplicate suppressed.', { correlationId, field: event.field, outcome: processingOutcome });
    return 'duplicate';
  }
  logger.info('Meta webhook event processing finished.', {
    correlationId,
    field: event.field,
    outcome: processingOutcome,
    messageCount: routedMessages.filter(Boolean).length,
    contactMatches: routedMessages.filter((item) => item?.existingContact).length,
    conversationMatches: routedMessages.filter((item) => item?.existingConversation).length,
    persistedStatusCount: statusQueries.filter((item) => item?.ref).length,
    internalMetaTest: isInternalMetaTest,
  });
  return processingOutcome;
}

type ReplyAutomationResult = 'sent' | 'skipped' | 'failed' | 'needs_review';

function automationResultSummary(result: ReplyAutomationResult, reason: string): string {
  const summaries: Record<string, string> = {
    sent: 'Reply sent.',
    opted_out: 'Skipped: contact opted out.',
    window_closed: 'Skipped: customer service window is closed.',
    billing_inactive: 'Skipped: workspace PAYG billing is not active.',
    recipient_restricted: 'Skipped: recipient is not authorized for this integration.',
    configuration_changed: 'Skipped: automation or connection changed before sending.',
    contact_unavailable: 'Skipped: workspace contact could not be verified.',
    consent_unavailable: 'Skipped: reply is not allowed by the current consent and service-window state.',
    credentials_unavailable: 'Failed: WhatsApp credentials are unavailable.',
    provider_rejected: 'Failed: Meta rejected the automated reply.',
    delivery_unknown: 'Needs review: Meta delivery could not be confirmed; automatic retry was prevented.',
    persistence_unknown: 'Needs review: Meta accepted the reply but Konnector could not confirm message storage.',
  };
  return (summaries[reason] || (result === 'failed' ? 'Automated reply failed.' : 'Automated reply was not sent.')).slice(0, 180);
}

async function writeAutomationResult(
  workspaceId: string,
  automationId: string,
  runId: string,
  state: ReplyAutomationResult,
  reason: string,
  providerMessageId?: string,
) {
  const batch = db.batch();
  const now = FieldValue.serverTimestamp();
  batch.set(db.doc(`workspaces/${workspaceId}/automations/${automationId}/runs/${runId}`), {
    state,
    reasonCode: reason,
    ...(providerMessageId ? { providerMessageId } : {}),
    summary: automationResultSummary(state, reason),
    finishedAt: now,
    updatedAt: now,
  }, { merge: true });
  batch.set(db.doc(`workspaces/${workspaceId}/automations/${automationId}`), {
    lastRunStatus: state,
    lastRunAt: now,
    lastRunSummary: automationResultSummary(state, reason),
  }, { merge: true });
  await batch.commit();
}

async function executeWhatsAppReplyAutomationRun(workspaceId: string, automationId: string, runId: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId) || !/^[A-Za-z0-9_-]{1,128}$/.test(automationId) || !/^run_[a-f0-9]{40}$/.test(runId)) return;
  const runRef = db.doc(`workspaces/${workspaceId}/automations/${automationId}/runs/${runId}`);
  const ruleRef = db.doc(`workspaces/${workspaceId}/automations/${automationId}`);
  const claim = await db.runTransaction(async (transaction) => {
    const run = await transaction.get(runRef);
    if (!run.exists || run.get('state') !== 'queued' || run.get('workspaceId') !== workspaceId || run.get('automationId') !== automationId) {
      return { claimed: false as const };
    }
    const integrationId = String(run.get('integrationId') || '');
    const conversationId = String(run.get('conversationId') || '');
    const inboundMessageId = String(run.get('inboundMessageId') || '');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(integrationId) || !/^[A-Za-z0-9_-]{1,128}$/.test(conversationId) || !/^[A-Za-z0-9_.:=+-]{1,256}$/.test(inboundMessageId) || inboundMessageId === '.' || inboundMessageId === '..') {
      transaction.update(runRef, { state: 'skipped', reasonCode: 'configuration_changed', summary: automationResultSummary('skipped', 'configuration_changed'), finishedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      transaction.set(ruleRef, { lastRunStatus: 'skipped', lastRunAt: FieldValue.serverTimestamp(), lastRunSummary: automationResultSummary('skipped', 'configuration_changed') }, { merge: true });
      return { claimed: false as const };
    }
    const conversationRef = db.doc(`workspaces/${workspaceId}/conversations/${conversationId}`);
    const messageRef = db.doc(`workspaces/${workspaceId}/messages/${inboundMessageId}`);
    const [rule, workspace, integration, conversation, inboundMessage] = await Promise.all([
      transaction.get(ruleRef),
      transaction.get(db.doc(`workspaces/${workspaceId}`)),
      transaction.get(db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`)),
      transaction.get(conversationRef),
      transaction.get(messageRef),
    ]);
    const contactId = String(conversation.get('contactId') || '');
    const contact = contactId && /^[A-Za-z0-9_-]{1,128}$/.test(contactId)
      ? await transaction.get(db.doc(`workspaces/${workspaceId}/contacts/${contactId}`))
      : null;
    const ruleData = rule.data() || {};
    const integrationData = integration.data() || {};
    const conversationData = conversation.data() || {};
    const messageText = String(inboundMessage.get('text') || '');
    const contactData = contact?.data() || {};
    let reason = '';
    if (!rule.exists || ruleData.workspaceId !== workspaceId || !isConfiguredWhatsAppReplyRule(ruleData) || !matchesWhatsAppReplyRule(ruleData, messageText)) reason = 'configuration_changed';
    else if (!workspace.exists || workspace.get('status') !== 'active' || workspace.get('deletionStatus') === 'deletion_requested' || !integration.exists || integrationData.workspaceId !== workspaceId || integrationData.provider !== 'whatsapp' || integrationData.status !== 'connected' || conversationData.workspaceId !== workspaceId || conversationData.integrationId !== integrationId || !inboundMessage.exists || inboundMessage.get('workspaceId') !== workspaceId || inboundMessage.get('conversationId') !== conversationId || inboundMessage.get('direction') !== 'inbound' || !contact?.exists || contactData.workspaceId !== workspaceId) reason = 'configuration_changed';
    else if (contactData.optInStatus === 'opted_out' || contactData.consentStatus === 'opted_out' || Boolean(contactData.consentWithdrawnAt)) reason = 'opted_out';
    else if (!isCustomerServiceWindowActive(conversationData.customerServiceWindowExpiresAt) || timestampToMillis(conversationData.lastInboundAt) === null) reason = 'window_closed';
    else if (integrationData.id !== integrationId || !integrationData.wabaId || !integrationData.phoneNumberId) reason = 'configuration_changed';
    if (reason) {
      transaction.update(runRef, { state: 'skipped', reasonCode: reason, summary: automationResultSummary('skipped', reason), finishedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      transaction.set(ruleRef, { lastRunStatus: 'skipped', lastRunAt: FieldValue.serverTimestamp(), lastRunSummary: automationResultSummary('skipped', reason) }, { merge: true });
      return { claimed: false as const };
    }
    let to = '';
    let conversationPhone = '';
    try {
      to = normalizeE164(String(contactData.phone || ''));
      conversationPhone = normalizeE164(String(conversationData.contactPhone || ''));
    } catch {
      transaction.update(runRef, { state: 'skipped', reasonCode: 'contact_unavailable', summary: automationResultSummary('skipped', 'contact_unavailable'), finishedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      transaction.set(ruleRef, { lastRunStatus: 'skipped', lastRunAt: FieldValue.serverTimestamp(), lastRunSummary: automationResultSummary('skipped', 'contact_unavailable') }, { merge: true });
      return { claimed: false as const };
    }
    if (to !== conversationPhone || to !== String(inboundMessage.get('from') || '')) {
      transaction.update(runRef, { state: 'skipped', reasonCode: 'contact_unavailable', summary: automationResultSummary('skipped', 'contact_unavailable'), finishedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      transaction.set(ruleRef, { lastRunStatus: 'skipped', lastRunAt: FieldValue.serverTimestamp(), lastRunSummary: automationResultSummary('skipped', 'contact_unavailable') }, { merge: true });
      return { claimed: false as const };
    }
    transaction.update(runRef, { state: 'sending', startedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    return {
      claimed: true as const,
      integrationId,
      conversationId,
      inboundMessageId,
      contactId,
      to,
      replyText: String(ruleData.replyText).trim(),
      graphVersion: String(integrationData.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0'),
      phoneNumberId: String(integrationData.phoneNumberId),
      wabaId: String(integrationData.wabaId),
    };
  });
  if (!claim.claimed) return;

  try {
    const billing = await billingAccountForWorkspace(workspaceId);
    const billingData = billing.accountSnapshot?.data() || {};
    if (!billing.workspaceSnapshot.exists || !billing.accountSnapshot?.exists || billingData.billingEnabled !== true || billingData.status !== 'active' || billing.workspaceSnapshot.get('billingStatus') !== 'active') {
      await writeAutomationResult(workspaceId, automationId, runId, 'skipped', 'billing_inactive');
      return;
    }
    const [integrationSnapshot, privateCredentialSnapshot, conversationSnapshot, ruleSnapshot] = await Promise.all([
      db.doc(`workspaces/${workspaceId}/integrations/${claim.integrationId}`).get(),
      db.doc(privateCredentialDocumentPath(workspaceId, claim.integrationId)).get(),
      db.doc(`workspaces/${workspaceId}/conversations/${claim.conversationId}`).get(),
      ruleRef.get(),
    ]);
    const integration = integrationSnapshot.data() || {};
    const privateCredential = privateCredentialSnapshot.data() || {};
    if (!integrationSnapshot.exists || integration.status !== 'connected' || integration.workspaceId !== workspaceId || !ruleSnapshot.exists || ruleSnapshot.get('enabled') !== true ||
        !conversationSnapshot.exists || !isCustomerServiceWindowActive(conversationSnapshot.get('customerServiceWindowExpiresAt')) ||
        !privateCredentialSnapshot.exists || privateCredential.wabaId !== claim.wabaId || privateCredential.phoneNumberId !== claim.phoneNumberId ||
        (privateCredential.internalTestAccount === true
          ? privateCredential.usesPlatformTestCredential !== true
          : typeof privateCredential.customerBusinessTokenEncrypted !== 'string')) {
      await writeAutomationResult(workspaceId, automationId, runId, 'skipped', 'configuration_changed');
      return;
    }
    if (privateCredential.internalTestAccount === true) {
      const allowedRecipients = Array.isArray(privateCredential.allowedTestRecipients) ? privateCredential.allowedTestRecipients : [];
      if (!allowedRecipients.includes(claim.to)) {
        await writeAutomationResult(workspaceId, automationId, runId, 'skipped', 'recipient_restricted');
        return;
      }
    }
    const contactSnapshot = await db.doc(`workspaces/${workspaceId}/contacts/${claim.contactId}`).get();
    const contact = contactSnapshot.data() || {};
    if (!contactSnapshot.exists || contact.workspaceId !== workspaceId || contact.optInStatus === 'opted_out' || contact.consentStatus === 'opted_out' || Boolean(contact.consentWithdrawnAt)) {
      await writeAutomationResult(workspaceId, automationId, runId, 'skipped', contactSnapshot.exists ? 'opted_out' : 'contact_unavailable');
      return;
    }
    const currentInboundTime = timestampToMillis(conversationSnapshot.get('lastInboundAt'));
    if (!hasCurrentWhatsAppConsent(contact) && (currentInboundTime === null || !isCustomerServiceWindowActive(conversationSnapshot.get('customerServiceWindowExpiresAt')))) {
      await writeAutomationResult(workspaceId, automationId, runId, 'skipped', 'consent_unavailable');
      return;
    }
    const accessToken = await getIntegrationToken(workspaceId, claim.integrationId, integration);
    if (!accessToken) {
      await writeAutomationResult(workspaceId, automationId, runId, 'failed', 'credentials_unavailable');
      return;
    }
    let metaResponse: globalThis.Response;
    let metaResult: Record<string, unknown>;
    try {
      metaResponse = await fetch(`https://graph.facebook.com/${claim.graphVersion}/${encodeURIComponent(claim.phoneNumberId)}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: claim.to.slice(1),
          type: 'text',
          text: { preview_url: false, body: claim.replyText },
        }),
        signal: AbortSignal.timeout(20_000),
      });
      metaResult = await metaResponse.json().catch(() => ({})) as Record<string, unknown>;
    } catch {
      await writeAutomationResult(workspaceId, automationId, runId, 'needs_review', 'delivery_unknown');
      logger.warn('WhatsApp reply automation delivery is unconfirmed.', { workspaceId, automationId, runId });
      return;
    }
    if (!metaResponse.ok) {
      await writeAutomationResult(workspaceId, automationId, runId, 'failed', 'provider_rejected');
      logger.warn('Meta rejected a WhatsApp reply automation send.', { workspaceId, automationId, runId, httpStatus: metaResponse.status });
      return;
    }
    const metaMessages = Array.isArray(metaResult.messages) ? metaResult.messages : [];
    const providerMessageId = metaMessages[0] && typeof metaMessages[0] === 'object' ? String((metaMessages[0] as Record<string, unknown>).id || '') : '';
    if (!providerMessageId) {
      await writeAutomationResult(workspaceId, automationId, runId, 'needs_review', 'delivery_unknown');
      return;
    }
    const messageId = crypto.randomBytes(16).toString('hex');
    const timestamp = FieldValue.serverTimestamp();
    const messageRecord = {
      id: messageId,
      workspaceId,
      integrationId: claim.integrationId,
      conversationId: claim.conversationId,
      direction: 'outbound',
      type: 'text',
      text: claim.replyText,
      status: 'sent',
      providerMessageId,
      isSimulated: false,
      senderUid: 'automation',
      automationId,
      automationRunId: runId,
      createdAt: timestamp,
    };
    const batch = db.batch();
    batch.create(db.doc(`workspaces/${workspaceId}/messages/${messageId}`), messageRecord);
    batch.set(db.doc(`workspaces/${workspaceId}/conversations/${claim.conversationId}/messages/${messageId}`), messageRecord);
    batch.set(db.doc(`workspaces/${workspaceId}/conversations/${claim.conversationId}`), {
      lastMessagePreview: claim.replyText.slice(0, 120),
      lastMessageAt: timestamp,
      updatedAt: timestamp,
    }, { merge: true });
    batch.set(runRef, {
      state: 'sent',
      reasonCode: 'sent',
      summary: automationResultSummary('sent', 'sent'),
      outboundMessageId: messageId,
      providerMessageId,
      finishedAt: timestamp,
      updatedAt: timestamp,
    }, { merge: true });
    batch.set(ruleRef, {
      lastRunStatus: 'sent',
      lastRunAt: timestamp,
      lastRunSummary: automationResultSummary('sent', 'sent'),
    }, { merge: true });
    const auditId = crypto.randomBytes(12).toString('hex');
    batch.set(db.doc(`workspaces/${workspaceId}/audit_logs/${auditId}`), {
      id: auditId,
      workspaceId,
      actorUid: 'automation',
      actorName: 'WhatsApp Reply Automation',
      action: 'automation.reply_sent',
      resourceType: 'message',
      resourceId: messageId,
      summary: `Automation ${automationId} sent a WhatsApp text reply.`,
      createdAt: timestamp,
    });
    try {
      await batch.commit();
    } catch {
      await writeAutomationResult(workspaceId, automationId, runId, 'needs_review', 'persistence_unknown').catch(() => undefined);
      logger.error('WhatsApp reply automation accepted by Meta but persistence failed.', { workspaceId, automationId, runId });
      return;
    }
    logger.info('WhatsApp reply automation sent.', { workspaceId, automationId, runId, outboundMessageId: messageId });
  } catch (error) {
    await writeAutomationResult(workspaceId, automationId, runId, 'failed', 'configuration_changed').catch(() => undefined);
    logger.error('WhatsApp reply automation failed before confirmed delivery.', {
      workspaceId,
      automationId,
      runId,
      errorType: error instanceof Error ? error.name : 'UnknownError',
    });
  }
}

export const processWhatsAppReplyAutomation = onDocumentCreated(
  {
    document: 'workspaces/{workspaceId}/automations/{automationId}/runs/{runId}',
    region: 'europe-west1',
    secrets: [KONNECTOR_SECRETS],
    retry: true,
  },
  async (event) => {
    const { workspaceId, automationId, runId } = event.params;
    await executeWhatsAppReplyAutomationRun(workspaceId, automationId, runId);
  },
);

// 2nd-Gen Meta Webhook Gateway
export const metaWebhook = onRequest({ region: 'europe-west1', secrets: [KONNECTOR_SECRETS] }, async (req, res) => {
  if (req.method === 'GET') {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const expected = await getRuntimeSecret('META_WEBHOOK_VERIFY_TOKEN');
    if (mode === 'subscribe' && typeof token === 'string' && typeof challenge === 'string' && token === expected) {
      res.status(200).type('text/plain').send(challenge);
      return;
    }
    res.status(403).type('text/plain').send('Forbidden');
    return;
  }

  if (req.method !== 'POST') {
    res.set('Allow', 'GET, POST').status(405).send('Method Not Allowed');
    return;
  }

  const rawBody = Buffer.isBuffer((req as Request & { rawBody?: Buffer }).rawBody)
    ? (req as Request & { rawBody: Buffer }).rawBody
    : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
  const appSecret = await getRuntimeSecret('META_APP_SECRET');
  if (!verifyMetaWebhookSignature(rawBody, req.header('x-hub-signature-256'), appSecret)) {
    res.status(401).send('Invalid signature');
    return;
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
  } catch {
    res.status(400).send('Invalid JSON');
    return;
  }
  if (payload.object !== 'whatsapp_business_account' && payload.object !== 'instagram' && payload.object !== 'page') {
    res.status(400).send('Unsupported webhook object');
    return;
  }

  // Store verified payloads for asynchronous, idempotent processing.
  const project = process.env.GCLOUD_PROJECT || '';
  const location = 'europe-west1';
  if (!project) {
    logger.error('Meta webhook cannot enqueue event: Cloud Functions project is unset.');
    res.status(503).send('Webhook processing unavailable');
    return;
  }
  const changes = extractMetaChanges(payload);
  if (changes.length === 0) {
    const testEventId = crypto.createHash('sha256').update(rawBody).digest('hex');
    try {
      await db.doc(`meta_webhook_unassigned/${testEventId}`).create({
        object: payload.object,
        receivedAt: FieldValue.serverTimestamp(),
        environmentClassification: 'unmatched_unverified',
        payload,
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 6) throw error;
    }
    res.status(200).json({ received: true, processed: 0 });
    return;
  }

  const parent = tasksClient.queuePath(project, location, META_WEBHOOK_TASK_QUEUE_NAME);
  const workerEndpoint = `https://${location}-${project}.cloudfunctions.net/processWebhookTask`;
  for (const event of changes) {
    const correlationId = metaWebhookCorrelationId(event.id);
    let storedPayloadPath = '';
    try {
      let taskEvent = event;
      const serializedValue = JSON.stringify(event.value);
      if (Buffer.byteLength(serializedValue, 'utf8') > 650 * 1024) {
        if (!/^[a-f\d]{64}$/i.test(event.id)) throw new Error('Invalid event id for large webhook storage.');
        storedPayloadPath = `meta-webhook-payloads/${event.id}.json`;
        await getStorage().bucket().file(storedPayloadPath).save(serializedValue, {
          resumable: false,
          contentType: 'application/json',
          metadata: { metadata: { purpose: 'verified-meta-webhook-processing', eventId: event.id } },
        });
        taskEvent = { ...event, value: {}, payloadStoragePath: storedPayloadPath };
      }
      await tasksClient.createTask({
        parent,
        task: {
          httpRequest: {
            httpMethod: 'POST',
            url: workerEndpoint,
            headers: { 'Content-Type': 'application/json' },
            body: encodeMetaWebhookTaskBody(taskEvent),
            oidcToken: { serviceAccountEmail: `${project}@appspot.gserviceaccount.com` },
          },
        },
      });
      logger.info('Meta webhook event enqueued.', {
        correlationId,
        queue: META_WEBHOOK_TASK_QUEUE_NAME,
        project,
        region: location,
        workerEndpoint,
        field: event.field,
      });
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code).slice(0, 32)
        : 'unknown';
      logger.error('Meta webhook task enqueue failed.', {
        correlationId,
        queue: META_WEBHOOK_TASK_QUEUE_NAME,
        project,
        region: location,
        errorCode: code,
      });
      if (storedPayloadPath) await getStorage().bucket().file(storedPayloadPath).delete({ ignoreNotFound: true }).catch(() => undefined);
      res.status(503).send('Unable to queue webhook events');
      return;
    }
  }
  res.status(200).json({ received: true });
});

// 2nd-Gen Cloud Task Worker for Retries & Asynchronous Webhook Forwarding
export const processWebhookTask = onTaskDispatched(
  {
    region: 'europe-west1',
    timeoutSeconds: 540,
    memory: '1GiB',
    retryConfig: { maxAttempts: 5, minBackoffSeconds: 5, maxBackoffSeconds: 120 },
    rateLimits: { maxConcurrentDispatches: 25 },
  },
  async (req) => {
    const taskEvent = req.data as ReturnType<typeof extractMetaChanges>[number] | undefined;
    const correlationId = metaWebhookCorrelationId(taskEvent?.id);
    if (!taskEvent?.id || !taskEvent.value || typeof taskEvent.value !== 'object') {
      logger.error('Meta webhook task contains an invalid event payload.', {
        correlationId,
        queue: req.queueName,
        retryCount: req.retryCount,
        executionCount: req.executionCount,
        dataPresent: Boolean(req.data),
      });
      return;
    }
    let event = taskEvent;
    if (taskEvent.payloadStoragePath) {
      if (!/^[a-f\d]{64}$/i.test(taskEvent.id) || taskEvent.payloadStoragePath !== `meta-webhook-payloads/${taskEvent.id}.json`) {
        logger.error('Meta webhook task contains an invalid private payload reference.', { correlationId });
        return;
      }
      const [payloadBytes] = await getStorage().bucket().file(taskEvent.payloadStoragePath).download();
      const restoredValue = JSON.parse(payloadBytes.toString('utf8')) as unknown;
      if (!restoredValue || typeof restoredValue !== 'object' || Array.isArray(restoredValue)) {
        throw new Error('Stored Meta webhook payload is invalid.');
      }
      event = { ...taskEvent, value: restoredValue as Record<string, unknown> };
    }
    logger.info('Meta webhook task processing started.', {
      correlationId,
      queue: req.queueName,
      retryCount: req.retryCount,
      executionCount: req.executionCount,
      field: event.field,
    });
    try {
      const outcome = await processMetaEvent(event);
      if (taskEvent.payloadStoragePath) {
        await getStorage().bucket().file(taskEvent.payloadStoragePath).delete({ ignoreNotFound: true }).catch(() => undefined);
      }
      logger.info('Meta webhook task completed.', {
        correlationId,
        queue: req.queueName,
        retryCount: req.retryCount,
        outcome,
      });
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code).slice(0, 32)
        : 'unknown';
      logger.error('Meta webhook task processing failed.', {
        correlationId,
        queue: req.queueName,
        retryCount: req.retryCount,
        executionCount: req.executionCount,
        errorCode: code,
      });
      throw error;
    }
  }
);

// Retention is deliberately dry-run unless RETENTION_DRY_RUN is explicitly set to "false".
// Only aggregate counts are logged; workspace identifiers and record contents are omitted.
export const enforceDataRetention = onSchedule(
  { region: 'europe-west1', schedule: '17 2 * * *', timeZone: 'UTC', retryCount: 3, timeoutSeconds: 540, memory: '1GiB' },
  async () => {
    const result = await runRetentionSweep(db);
    logger.info('Retention sweep completed', {
      dryRun: result.dryRun,
      workspacesScanned: result.workspacesScanned,
      messages: result.messages,
      notes: result.notes,
      conversations: result.conversations,
      contacts: result.contacts,
      webhookPayloads: result.webhookPayloads,
      webhookDeliveries: result.webhookDeliveries,
      media: result.media,
      unmatchedWebhookPayloads: result.unmatchedWebhookPayloads,
      deletedWabaTombstones: result.deletedWabaTombstones,
      truncatedQueries: result.truncatedQueries,
    });
  },
);

// These short-lived request counters are expired independently of customer data retention.
export const cleanupApiRateLimits = onSchedule(
  { region: 'europe-west1', schedule: '10 3 * * *', timeZone: 'UTC', retryCount: 3, maxInstances: 1 },
  async () => {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    let removed = 0;
    for (let page = 0; page < 20; page += 1) {
      const snapshot = await db.collection('api_rate_limits').where('expiresAt', '<', cutoff).limit(400).get();
      if (snapshot.empty) break;
      const batch = db.batch();
      for (const document of snapshot.docs) batch.delete(document.ref);
      await batch.commit();
      removed += snapshot.size;
      if (snapshot.size < 400) break;
    }
    logger.info('Cleaned expired API rate-limit counters', { removed });
  },
);

export const processDataDeletion = onTaskDispatched(
  {
    region: 'europe-west1',
    timeoutSeconds: 540,
    memory: '1GiB',
    retryConfig: { maxAttempts: 8, minBackoffSeconds: 10, maxBackoffSeconds: 300, maxDoublings: 5 },
    rateLimits: { maxConcurrentDispatches: 2 },
  },
  async (req) => {
    const { requestId, workspaceId, requestingUid } = (req.data || {}) as Record<string, string>;
    if (!/^[a-f0-9]{64}$/.test(requestId || '') || !/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId || '') || !requestingUid) {
      throw new Error('Invalid deletion task payload');
    }
    const requestRef = db.doc(`data_deletion_requests/${requestId}`);
    const request = await requestRef.get();
    if (request.exists && request.data()?.status === 'completed') return;
    if (!request.exists || request.data()?.workspaceId !== workspaceId || request.data()?.requestedByUid !== requestingUid) {
      throw new Error('Deletion request authorization mismatch');
    }
    await requestRef.set({ status: 'processing', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    try {
      // Remove provider onboarding indexes linked to this tenant before recursively purging it.
      const workspaceRef = db.doc(`workspaces/${workspaceId}`);
      const [integrations, linkedClaims, linkedPending] = await Promise.all([
        workspaceRef.collection('integrations').get(),
        db.collection('meta_hosted_onboarding_claims').where('workspaceId', '==', workspaceId).get(),
        db.collection('meta_hosted_onboarding_pending').where('workspaceId', '==', workspaceId).get(),
      ]);
      const wabaIds = new Set<string>();
      for (const integration of integrations.docs) {
        const wabaId = integration.data().wabaId;
        if (typeof wabaId === 'string' && /^\d{1,64}$/.test(wabaId)) wabaIds.add(wabaId);
      }
      for (const item of [...linkedClaims.docs, ...linkedPending.docs]) {
        const wabaId = item.data().wabaId;
        if (typeof wabaId === 'string' && /^\d{1,64}$/.test(wabaId)) wabaIds.add(wabaId);
      }
      const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
      for (const wabaId of wabaIds) {
        await db.doc(deletedWabaTombstonePath(wabaId)).set({
          createdAt: FieldValue.serverTimestamp(),
          expiresAt,
          purpose: 'ignore_webhooks_after_workspace_deletion',
        }, { merge: true });
        // Remove unmatched raw payloads retained before this account was associated/deleted.
        for (;;) {
          const unmatched = await db.collection('meta_webhook_unassigned').where('wabaId', '==', wabaId).limit(400).get();
          if (unmatched.empty) break;
          const batch = db.batch();
          for (const item of unmatched.docs) batch.delete(item.ref);
          await batch.commit();
        }
      }
      for (const page of [linkedClaims, linkedPending]) {
        for (let offset = 0; offset < page.docs.length; offset += 400) {
          const batch = db.batch();
          for (const item of page.docs.slice(offset, offset + 400)) batch.delete(item.ref);
          await batch.commit();
        }
      }
      await db.recursiveDelete(workspaceRef);
      // Workspace-scoped object paths are removed. Non-namespaced/external media URLs cannot be purged here.
      await getStorage().bucket().deleteFiles({ prefix: `workspaces/${workspaceId}/` });
      await requestRef.set({
        status: 'completed', completedAt: FieldValue.serverTimestamp(),
        workspaceId: FieldValue.delete(), requestedByUid: FieldValue.delete(),
      }, { merge: true });
    } catch (error) {
      const retryCount = Number(request.data()?.retryCount || 0) + 1;
      await requestRef.set({
        status: retryCount >= 8 ? 'retry_required' : 'retrying',
        retryCount,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      throw error;
    }
  },
);
