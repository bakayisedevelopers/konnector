import type { ProviderId, WorkspaceRole, WebhookEventType } from './types.ts';

export interface ProviderCatalogItem {
  id: ProviderId;
  name: string;
  category: 'Messaging' | 'Social' | 'Communication' | 'Intelligence' | 'Extensibility';
  description: string;
  implemented: boolean;
  supportsMultipleConnections: boolean;
  capabilities: string[];
  docsPath: string;
}

export const PROVIDER_CATALOG: ProviderCatalogItem[] = [
  {
    id: 'whatsapp',
    name: 'WhatsApp Cloud API',
    category: 'Messaging',
    description: 'Direct Meta Graph API integration for text, rich media, interactive messages, templates, and 24-hour customer service windows.',
    implemented: true,
    supportsMultipleConnections: true,
    capabilities: ['Text & Media', 'Interactive Buttons & Lists', 'Approved Templates', '24h Session Window', 'Webhook Delivery Receipts'],
    docsPath: 'docs#whatsapp',
  },
  {
    id: 'instagram',
    name: 'Instagram Messaging',
    category: 'Social',
    description: 'Unified Instagram Direct Messages, story mentions, and comment-to-DM workflows via Meta Graph API.',
    implemented: false,
    supportsMultipleConnections: true,
    capabilities: ['Direct Messages', 'Story Replies', 'Ice Breakers'],
    docsPath: 'docs#roadmap',
  },
  {
    id: 'messenger',
    name: 'Facebook Messenger',
    category: 'Messaging',
    description: 'Customer support and automated order notifications through Facebook Page Messenger threads.',
    implemented: false,
    supportsMultipleConnections: true,
    capabilities: ['Page Messaging', 'Quick Replies', 'Persistent Menus'],
    docsPath: 'docs#roadmap',
  },
  {
    id: 'telegram',
    name: 'Telegram Bot API',
    category: 'Messaging',
    description: 'High-throughput bot messaging, inline keyboards, and group notifications.',
    implemented: false,
    supportsMultipleConnections: true,
    capabilities: ['Bot Commands', 'Inline Keyboards', 'File Transfers'],
    docsPath: 'docs#roadmap',
  },
  {
    id: 'facebook_pages',
    name: 'Facebook Pages',
    category: 'Social',
    description: 'Page post publishing, comment moderation, and lead-gen form webhook ingestion.',
    implemented: false,
    supportsMultipleConnections: true,
    capabilities: ['Post Publishing', 'Comment Streams', 'Lead Ads Webhooks'],
    docsPath: 'docs#roadmap',
  },
  {
    id: 'tiktok',
    name: 'TikTok Business',
    category: 'Social',
    description: 'Creator content publishing, business messaging, and lead capture synchronization.',
    implemented: false,
    supportsMultipleConnections: false,
    capabilities: ['Business Messaging', 'Video Publishing', 'Analytics'],
    docsPath: 'docs#roadmap',
  },
  {
    id: 'linkedin',
    name: 'LinkedIn Pages',
    category: 'Social',
    description: 'B2B organization updates, lead-gen form sync, and community engagement.',
    implemented: false,
    supportsMultipleConnections: true,
    capabilities: ['Organization Posts', 'Lead Sync', 'Engagement Metrics'],
    docsPath: 'docs#roadmap',
  },
  {
    id: 'x',
    name: 'X (Twitter)',
    category: 'Social',
    description: 'Direct message customer care and account activity webhook routing.',
    implemented: false,
    supportsMultipleConnections: false,
    capabilities: ['Direct Messages', 'Account Activity API'],
    docsPath: 'docs#roadmap',
  },
  {
    id: 'email',
    name: 'Transactional Email',
    category: 'Communication',
    description: 'Inbound parsing and DKIM-signed transactional outbound email routing.',
    implemented: false,
    supportsMultipleConnections: true,
    capabilities: ['SMTP / API Relay', 'Inbound Parsing', 'Bounce Tracking'],
    docsPath: 'docs#roadmap',
  },
  {
    id: 'sms',
    name: 'Programmable SMS',
    category: 'Communication',
    description: 'Regional carrier SMS fallback for OTPs and offline notifications.',
    implemented: false,
    supportsMultipleConnections: true,
    capabilities: ['Global & ZA Routes', 'Delivery Reports', 'Shortcodes'],
    docsPath: 'docs#roadmap',
  },
  {
    id: 'ai_agents',
    name: 'AI Agents',
    category: 'Intelligence',
    description: 'Optional Gemini and multi-provider conversational agents with policy guardrails and tool calling.',
    implemented: false,
    supportsMultipleConnections: true,
    capabilities: ['Gemini Integration', 'Knowledge Base', 'Human Escalation'],
    docsPath: 'docs#ai-agents',
  },
  {
    id: 'custom_api',
    name: 'Custom Adapter API',
    category: 'Extensibility',
    description: 'Bring-your-own HTTP adapter adhering to the Konnector standardized provider contract.',
    implemented: false,
    supportsMultipleConnections: true,
    capabilities: ['Custom Outbound Hook', 'Standardized Inbound Mapping'],
    docsPath: 'docs#architecture',
  },
];

export const WEBHOOK_EVENTS: { id: WebhookEventType; label: string; description: string }[] = [
  { id: 'message.received', label: 'message.received', description: 'Triggered when an inbound customer message arrives.' },
  { id: 'message.sent', label: 'message.sent', description: 'Triggered when Konnector accepts an outbound message.' },
  { id: 'message.delivered', label: 'message.delivered', description: 'Triggered when the provider confirms device delivery.' },
  { id: 'message.read', label: 'message.read', description: 'Triggered when the recipient reads the message.' },
  { id: 'message.failed', label: 'message.failed', description: 'Triggered when provider delivery fails.' },
  { id: 'integration.connected', label: 'integration.connected', description: 'Triggered when a channel integration becomes active.' },
  { id: 'integration.disconnected', label: 'integration.disconnected', description: 'Triggered when a channel integration is disconnected.' },
  { id: 'template.status_updated', label: 'template.status_updated', description: 'Triggered when Meta updates a template approval status.' },
];

export const API_KEY_SCOPES = [
  'messages:write',
] as const;

export const DEFAULT_PRICING_MATRIX = [
  {
    id: 'whatsapp_za_utility',
    provider: 'whatsapp',
    countryCode: 'ZA',
    category: 'UTILITY' as const,
    rateUsd: 0.0076,
    usdToZarRate: 18.2,
    freeTierAllowance: 1000,
    effectiveDate: '2026-01-01',
  },
  {
    id: 'whatsapp_za_marketing',
    provider: 'whatsapp',
    countryCode: 'ZA',
    category: 'MARKETING' as const,
    rateUsd: 0.0379,
    usdToZarRate: 18.2,
    freeTierAllowance: 0,
    effectiveDate: '2026-01-01',
  },
  {
    id: 'whatsapp_za_auth',
    provider: 'whatsapp',
    countryCode: 'ZA',
    category: 'AUTHENTICATION' as const,
    rateUsd: 0.0068,
    usdToZarRate: 18.2,
    freeTierAllowance: 0,
    effectiveDate: '2026-01-01',
  },
  {
    id: 'whatsapp_za_service',
    provider: 'whatsapp',
    countryCode: 'ZA',
    category: 'SERVICE' as const,
    rateUsd: 0.0,
    usdToZarRate: 18.2,
    freeTierAllowance: 1000,
    effectiveDate: '2026-01-01',
  },
];

// Validation boundaries synchronized with firebase-blueprint.json & firestore.rules
export const BLUEPRINT_LIMITS = {
  ID_REGEX: /^[a-zA-Z0-9_-]+$/,
  SLUG_REGEX: /^[a-z0-9-]+$/,
  TEMPLATE_NAME_REGEX: /^[a-z0-9_]+$/,
  WORKSPACE_NAME_MAX: 100,
  DISPLAY_NAME_MAX: 120,
  MESSAGE_TEXT_MAX: 4096,
  TEMPLATE_BODY_MAX: 1024,
  NOTE_BODY_MAX: 2000,
  API_KEY_NAME_MAX: 80,
  WEBHOOK_URL_MAX: 500,
} as const;

export function canManageWorkspaceSettings(role?: WorkspaceRole | null): boolean {
  return role === 'Owner' || role === 'Administrator';
}

export function canManageIntegrationsAndKeys(role?: WorkspaceRole | null): boolean {
  return role === 'Owner' || role === 'Administrator' || role === 'Developer';
}

export function canSendMessages(role?: WorkspaceRole | null): boolean {
  return role === 'Owner' || role === 'Administrator' || role === 'Developer' || role === 'Agent';
}

export function buildOpenApiSpec(baseUrl: string) {
  return {
    openapi: '3.1.0',
    info: { title: 'Konnector WhatsApp API', version: '1.0.0', description: 'Workspace-scoped WhatsApp Cloud API messaging.' },
    servers: [{ url: baseUrl, description: 'Konnector API Gateway' }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Workspace API key prefixed with kn_test_ or kn_live_',
        },
      },
    },
    paths: {
      '/health': { get: { summary: 'Check API availability', responses: { '200': { description: 'API is available.' } } } },
      '/messages': { post: {
        summary: 'Send a WhatsApp message', security: [{ BearerAuth: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['integrationId', 'to', 'type', 'content'], properties: { integrationId: { type: 'string' }, to: { type: 'string', description: 'E.164 recipient saved as an opted-in workspace contact.' }, type: { type: 'string', enum: ['text', 'template', 'image', 'video', 'audio', 'document'] }, content: { type: 'object' } } } } } },
        responses: { '202': { description: 'Message accepted by Meta.' }, '401': { description: 'API key is invalid.' }, '422': { description: 'Recipient consent, template, or 24-hour service-window requirement was not met.' } },
      } },
    },
  };
}
