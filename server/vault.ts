import fs from 'node:fs';
import path from 'node:path';
import type {
  EnvironmentMode,
  MessageStatus,
  MessageType,
  PlatformConfig,
  TemplateCategory,
  TemplateStatus,
  WebhookEventType,
  WorkspaceRole,
} from '../src/shared/types.ts';

export interface StoredIntegrationCredential {
  integrationId: string;
  workspaceId: string;
  provider: 'whatsapp';
  label: string;
  mode: EnvironmentMode;
  status: 'connected' | 'disconnected' | 'pending_authorization' | 'action_required';
  onboardingMethod: 'manual' | 'embedded_signup' | 'test_simulation';
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  metaAppId: string;
  graphApiVersion: string;
  encryptedAccessToken: string;
  encryptedAppSecret: string;
  updatedAt: string;
}

export interface StoredApiKey {
  id: string;
  workspaceId: string;
  name: string;
  environment: 'test' | 'production';
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  ipAllowlist: string[];
  status: 'active' | 'revoked' | 'expired';
  expiresAt?: string;
  lastUsedAt?: string;
  createdBy: string;
  createdAt: string;
}

export interface StoredWebhookEndpoint {
  id: string;
  workspaceId: string;
  url: string;
  description?: string;
  events: WebhookEventType[];
  enabled: boolean;
  encryptedSigningSecret: string;
  signingSecretHint: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredWebhookDelivery {
  id: string;
  workspaceId: string;
  webhookId: string;
  url: string;
  event: WebhookEventType | string;
  payloadJson: string;
  status: 'delivered' | 'retrying' | 'failed';
  httpStatus?: number;
  attempts: number;
  lastError?: string;
  createdAt: string;
}

export interface VaultState {
  workspaces: Record<
    string,
    {
      id: string;
      name: string;
      slug: string;
      ownerId: string;
      currency: 'ZAR' | 'USD';
      environmentMode: EnvironmentMode;
      status: 'active' | 'pending_approval' | 'suspended';
      updatedAt: string;
    }
  >;
  memberships: Record<string, { workspaceId: string; uid: string; role: WorkspaceRole }>;
  integrations: Record<string, StoredIntegrationCredential>;
  apiKeys: Record<string, StoredApiKey>;
  webhooks: Record<string, StoredWebhookEndpoint>;
  webhookDeliveries: StoredWebhookDelivery[];
  contacts: Record<
    string,
    {
      id: string;
      workspaceId: string;
      name: string;
      phone: string;
      optInStatus: 'opted_in' | 'opted_out' | 'pending';
      updatedAt: string;
    }
  >;
  conversations: Record<
    string,
    {
      id: string;
      workspaceId: string;
      integrationId: string;
      contactId: string;
      contactName: string;
      contactPhone: string;
      status: 'open' | 'pending' | 'resolved' | 'closed';
      customerServiceWindowExpiresAt?: string;
      lastMessagePreview?: string;
      updatedAt: string;
    }
  >;
  messages: Record<
    string,
    {
      id: string;
      workspaceId: string;
      integrationId: string;
      conversationId: string;
      direction: 'inbound' | 'outbound';
      type: MessageType;
      text?: string;
      templateName?: string;
      to: string;
      from?: string;
      status: MessageStatus;
      providerMessageId?: string;
      isSimulated: boolean;
      createdAt: string;
    }
  >;
  templates: Record<
    string,
    {
      id: string;
      workspaceId: string;
      name: string;
      category: TemplateCategory;
      language: string;
      bodyText: string;
      status: TemplateStatus;
      updatedAt: string;
    }
  >;
  usage: Record<
    string,
    {
      id: string;
      workspaceId: string;
      date: string;
      channel: string;
      category: TemplateCategory | 'SERVICE';
      incomingMessages: number;
      outgoingMessages: number;
      deliveredMessages: number;
      failedMessages: number;
      apiRequests: number;
      webhookDeliveries: number;
      estimatedCostUsd: number;
      estimatedCostZar: number;
      isSimulated: boolean;
    }
  >;
  idempotency: Record<string, { statusCode: number; body: unknown; expiresAt: number }>;
  processedMetaEventIds: string[];
  platformConfig: PlatformConfig;
}

const DATA_DIR = path.resolve(process.cwd(), '.konnector-data');
const VAULT_FILE = path.join(DATA_DIR, 'vault.json');

function createDefaultVaultState(): VaultState {
  return {
    workspaces: {},
    memberships: {},
    integrations: {},
    apiKeys: {},
    webhooks: {},
    webhookDeliveries: [],
    contacts: {},
    conversations: {},
    messages: {},
    templates: {},
    usage: {},
    idempotency: {},
    processedMetaEventIds: [],
    platformConfig: {
      id: 'global',
      embeddedSignupEnabled: process.env.FEATURE_EMBEDDED_SIGNUP === 'true',
      billingEnabled: process.env.FEATURE_BILLING_ENABLED === 'true',
      aiAgentsEnabled: process.env.FEATURE_AI_AGENTS_ENABLED === 'true',
      metaGraphApiVersion: process.env.META_GRAPH_API_VERSION || 'v22.0',
      updatedAt: new Date().toISOString(),
    },
  };
}

let vaultCache: VaultState | null = null;

export function getVault(): VaultState {
  if (vaultCache) return vaultCache;
  if (fs.existsSync(VAULT_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8')) as VaultState;
      vaultCache = { ...createDefaultVaultState(), ...parsed };
      return vaultCache;
    } catch {
      vaultCache = createDefaultVaultState();
      return vaultCache;
    }
  }
  vaultCache = createDefaultVaultState();
  return vaultCache;
}

export function saveVault(): void {
  if (!vaultCache) return;
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(VAULT_FILE, JSON.stringify(vaultCache, null, 2), 'utf8');
}

export function resetVaultForTests(): void {
  vaultCache = createDefaultVaultState();
}

export function getMemberRoleFromVault(workspaceId: string, uid: string): WorkspaceRole | null {
  const vault = getVault();
  const membership = vault.memberships[`${workspaceId}:${uid}`];
  if (membership) return membership.role;
  const ws = vault.workspaces[workspaceId];
  if (ws && ws.ownerId === uid) return 'Owner';
  return null;
}

export function recordUsageInVault(params: {
  workspaceId: string;
  channel?: string;
  category?: TemplateCategory | 'SERVICE';
  incomingMessages?: number;
  outgoingMessages?: number;
  deliveredMessages?: number;
  failedMessages?: number;
  apiRequests?: number;
  webhookDeliveries?: number;
  isSimulated?: boolean;
}): void {
  const vault = getVault();
  const date = new Date().toISOString().slice(0, 10);
  const channel = params.channel || 'whatsapp';
  const category = params.category || 'SERVICE';
  const id = `${params.workspaceId}_${date}_${channel}_${category}`;
  const existing = vault.usage[id] || {
    id,
    workspaceId: params.workspaceId,
    date,
    channel,
    category,
    incomingMessages: 0,
    outgoingMessages: 0,
    deliveredMessages: 0,
    failedMessages: 0,
    apiRequests: 0,
    webhookDeliveries: 0,
    estimatedCostUsd: 0,
    estimatedCostZar: 0,
    isSimulated: Boolean(params.isSimulated),
  };

  existing.incomingMessages += params.incomingMessages || 0;
  existing.outgoingMessages += params.outgoingMessages || 0;
  existing.deliveredMessages += params.deliveredMessages || 0;
  existing.failedMessages += params.failedMessages || 0;
  existing.apiRequests += params.apiRequests || 0;
  existing.webhookDeliveries += params.webhookDeliveries || 0;

  const unitRateUsd =
    category === 'MARKETING' ? 0.0379 : category === 'UTILITY' ? 0.0076 : category === 'AUTHENTICATION' ? 0.0068 : 0;
  const totalBillable = existing.isSimulated ? 0 : existing.outgoingMessages;
  existing.estimatedCostUsd = Number((totalBillable * unitRateUsd).toFixed(4));
  existing.estimatedCostZar = Number((existing.estimatedCostUsd * 18.2).toFixed(4));

  vault.usage[id] = existing;
  saveVault();
}
