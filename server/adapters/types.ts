import type { EnvironmentMode, MessageType, ProviderId } from '../../src/shared/types.ts';

export interface OutboundMessageInput {
  to: string;
  type: MessageType;
  content: {
    text?: string;
    mediaUrl?: string;
    caption?: string;
    filename?: string;
    latitude?: number;
    longitude?: number;
    locationName?: string;
    locationAddress?: string;
    templateName?: string;
    templateLanguage?: string;
    templateParams?: string[];
    buttons?: { id: string; title: string }[];
    listTitle?: string;
    listButtonText?: string;
    listSections?: { title: string; rows: { id: string; title: string; description?: string }[] }[];
  };
  replyToProviderMessageId?: string;
}

export interface OutboundSendResult {
  success: boolean;
  providerMessageId?: string;
  isSimulated: boolean;
  status: 'sent' | 'failed';
  errorCode?: string;
  errorMessage?: string;
  rawStatusCode?: number;
}

export interface ConnectionValidationResult {
  valid: boolean;
  displayPhoneNumber?: string;
  verifiedName?: string;
  qualityRating?: string;
  errorMessage?: string;
}

export interface NormalizedInboundEvent {
  provider: ProviderId;
  providerEventId: string;
  phoneNumberId: string;
  from: string;
  contactName?: string;
  type: MessageType;
  text?: string;
  mediaId?: string;
  timestampIso: string;
  isStatusUpdate?: boolean;
  statusUpdate?: {
    providerMessageId: string;
    status: 'sent' | 'delivered' | 'read' | 'failed';
  };
}

export interface ProviderCredentials {
  accessToken: string;
  appSecret?: string;
  phoneNumberId?: string;
  wabaId?: string;
  metaAppId?: string;
  graphApiVersion?: string;
}

export interface IntegrationAdapter {
  readonly provider: ProviderId;
  validateConnection(credentials: ProviderCredentials, mode: EnvironmentMode): Promise<ConnectionValidationResult>;
  sendMessage(
    credentials: ProviderCredentials,
    input: OutboundMessageInput,
    mode: EnvironmentMode
  ): Promise<OutboundSendResult>;
  parseWebhookPayload(payload: unknown): NormalizedInboundEvent[];
}
