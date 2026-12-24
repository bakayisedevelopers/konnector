export type WorkspaceRole = 'Owner' | 'Administrator' | 'Developer' | 'Agent' | 'Viewer';

export type ProviderId =
  | 'whatsapp'
  | 'instagram'
  | 'messenger'
  | 'telegram'
  | 'facebook_pages'
  | 'tiktok'
  | 'linkedin'
  | 'x'
  | 'email'
  | 'sms'
  | 'ai_agents'
  | 'custom_api';

export type IntegrationStatus =
  | 'not_connected'
  | 'connected'
  | 'pending_authorization'
  | 'action_required'
  | 'disconnected'
  | 'coming_soon';

export type EnvironmentMode = 'development' | 'test' | 'production';
export type CurrencyCode = 'ZAR' | 'USD';

export type MessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'location'
  | 'interactive_buttons'
  | 'interactive_list'
  | 'template';

export type MessageDirection = 'inbound' | 'outbound';
export type MessageStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed';
export type TemplateCategory = 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
export type TemplateStatus = 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED' | 'DISABLED' | 'DRAFT';

export type WebhookEventType =
  | 'message.received'
  | 'message.sent'
  | 'message.delivered'
  | 'message.read'
  | 'message.failed'
  | 'integration.connected'
  | 'integration.disconnected'
  | 'template.status_updated';

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  industry?: string;
  country?: string;
  currency: CurrencyCode;
  environmentMode: EnvironmentMode;
  status: 'active' | 'pending_approval' | 'suspended';
  isReviewWorkspace?: boolean;
  dataRetentionDays?: number;
  apiRateLimitPlan?: 'free' | 'starter' | 'growth' | 'enterprise';
  deletionStatus?: 'active' | 'deletion_requested';
  billingAccountId?: string;
  billingStatus?: 'setup_required' | 'active' | 'past_due' | 'suspended' | 'inactive';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkspaceMember {
  uid: string;
  workspaceId: string;
  displayName: string;
  email?: string;
  role: WorkspaceRole;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Integration {
  id: string;
  workspaceId: string;
  provider: ProviderId;
  label: string;
  onboardingMethod: 'manual' | 'embedded_signup' | 'test_simulation';
  connectionMethod?: 'standard_cloud_api' | 'whatsapp_business_app_coexistence';
  businessPortfolioId?: string;
  coexistenceStatus?: string;
  coexistenceContactsSyncStatus?: string;
  coexistenceHistorySyncStatus?: string;
  coexistenceContactsSyncRequestId?: string;
  coexistenceHistorySyncRequestId?: string;
  coexistenceHistorySyncProgress?: number;
  coexistenceHistorySyncPhase?: number;
  mode: EnvironmentMode;
  status: IntegrationStatus;
  wabaId?: string;
  phoneNumberId?: string;
  displayPhoneNumber?: string;
  metaAppId?: string;
  graphApiVersion?: string;
  hasStoredCredentials: boolean;
  healthStatus?: 'healthy' | 'degraded' | 'offline' | 'unconfigured';
  internalTestAccount?: boolean;
  assetValidationStatus?: 'verified' | 'failed';
  assetValidatedAt?: unknown;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Contact {
  id: string;
  workspaceId: string;
  name: string;
  phone: string;
  channel: 'whatsapp';
  optInStatus: 'opted_in' | 'opted_out' | 'pending';
  consentStatus?: 'opted_in' | 'opted_out' | 'pending';
  consentAt?: unknown;
  consentSource?: string;
  consentPurpose?: string;
  consentEvidenceReference?: string;
  consentRecordedByUid?: string;
  consentWithdrawnAt?: unknown;
  consentWithdrawalReason?: string;
  tags?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Conversation {
  id: string;
  workspaceId: string;
  integrationId: string;
  contactId: string;
  contactName: string;
  contactPhone: string;
  channel: 'whatsapp';
  status: 'open' | 'pending' | 'resolved' | 'closed';
  assignedToUid?: string;
  unreadCount: number;
  lastMessagePreview?: string;
  lastInboundAt?: unknown;
  customerServiceWindowExpiresAt?: unknown;
  tags?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Message {
  id: string;
  workspaceId: string;
  conversationId: string;
  direction: MessageDirection;
  origin?: 'cloud_api' | 'whatsapp_business_app' | 'whatsapp_business_app_history';
  billable?: boolean;
  type: MessageType;
  text?: string;
  templateName?: string;
  mediaUrl?: string;
  mediaId?: string;
  mediaMimeType?: string;
  mediaFileName?: string;
  mediaStoragePath?: string;
  status: MessageStatus;
  providerMessageId?: string;
  isSimulated: boolean;
  senderUid?: string;
  createdAt?: unknown;
}

export interface InternalNote {
  id: string;
  workspaceId: string;
  conversationId: string;
  authorUid: string;
  authorName: string;
  body: string;
  createdAt?: unknown;
}

export interface MessageTemplate {
  id: string;
  workspaceId: string;
  name: string;
  category: TemplateCategory;
  language: string;
  bodyText: string;
  headerText?: string;
  footerText?: string;
  status: TemplateStatus;
  source?: 'local' | 'meta';
  wabaId?: string;
  providerTemplateId?: string | null;
  providerApprovalStatus?: string;
  rejectionReason?: string | null;
  components?: unknown[];
  bodyVariableExamples?: Record<string, string>;
  submissionStatus?: 'submitting' | 'failed' | 'submitted';
  submissionStartedAt?: unknown;
  submissionError?: Record<string, unknown>;
  lastProviderError?: Record<string, unknown>;
  reconciledFromIds?: string[];
  updatedBy?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ApiKeyMeta {
  id: string;
  workspaceId: string;
  name: string;
  environment: 'test' | 'production';
  keyPrefix: string;
  scopes: string[];
  ipAllowlist?: string[];
  status: 'active' | 'revoked' | 'expired';
  expiresAt?: string;
  lastUsedAt?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WebhookEndpoint {
  id: string;
  workspaceId: string;
  url: string;
  description?: string;
  events: WebhookEventType[];
  enabled: boolean;
  signingSecretHint?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WebhookDelivery {
  id: string;
  workspaceId: string;
  webhookId: string;
  event: string;
  status: 'delivered' | 'retrying' | 'failed';
  httpStatus?: number;
  attempts: number;
  createdAt?: unknown;
}

export interface UsageRecord {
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
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  workspaceId: string;
  actorUid: string;
  actorName: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  summary: string;
  createdAt?: unknown;
}

export interface AutomationRule {
  id: string;
  workspaceId: string;
  name: string;
  trigger: 'message.received' | 'booking.created' | 'order.updated' | 'appointment.reminder' | 'lead.captured';
  actionType: 'auto_reply' | 'route_agent' | 'escalate_human' | 'webhook_call' | 'ai_agent';
  matchMode?: 'any_text' | 'contains' | 'exact' | 'starts_with';
  matchText?: string;
  replyText?: string;
  priority?: number;
  enabled: boolean;
  lastRunStatus?: 'sent' | 'skipped' | 'failed' | 'needs_review';
  lastRunAt?: unknown;
  lastRunSummary?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AiAgentConfig {
  id: string;
  workspaceId: string;
  name: string;
  provider: 'gemini' | 'openai' | 'anthropic' | 'custom';
  model?: string;
  systemInstructions?: string;
  enabled: boolean;
  policyAcknowledged: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProviderPricing {
  id: string;
  provider: string;
  countryCode: string;
  category: TemplateCategory | 'SERVICE';
  rateUsd: number;
  usdToZarRate: number;
  freeTierAllowance: number;
  effectiveDate: string;
  updatedAt?: unknown;
}

export interface PlatformConfig {
  id: string;
  embeddedSignupEnabled: boolean;
  billingEnabled: boolean;
  aiAgentsEnabled: boolean;
  metaGraphApiVersion: string;
  updatedAt?: unknown;
}

export interface PublicRuntimeConfig {
  apiBaseUrl: string;
  metaGraphApiVersion: string;
  embeddedSignupEnabled: boolean;
  embeddedSignupMode: 'disabled' | 'internal_testing' | 'production';
  billingEnabled: boolean;
  aiAgentsEnabled: boolean;
  metaAppIdConfigured: boolean;
  embeddedSignupConfigIdConfigured: boolean;
}
