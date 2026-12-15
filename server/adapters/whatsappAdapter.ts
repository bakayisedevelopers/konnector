import crypto from 'node:crypto';
import { timestampToDate } from '../../src/lib/customerServiceWindow.ts';
import type { EnvironmentMode } from '../../src/shared/types.ts';
import type {
  ConnectionValidationResult,
  IntegrationAdapter,
  NormalizedInboundEvent,
  OutboundMessageInput,
  OutboundSendResult,
  ProviderCredentials,
} from './types.ts';

function resolveGraphVersion(override?: string): string {
  return override?.trim() || process.env.META_GRAPH_API_VERSION?.trim() || 'v22.0';
}

export function isWithin24HourWindow(windowExpiresAt?: unknown | null, nowMillis = Date.now()): boolean {
  const expiry = timestampToDate(windowExpiresAt);
  return Boolean(expiry && expiry.getTime() > nowMillis);
}

export function buildWhatsAppGraphPayload(input: OutboundMessageInput): Record<string, unknown> {
  const base: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: input.to,
  };

  if (input.replyToProviderMessageId) {
    base.context = { message_id: input.replyToProviderMessageId };
  }

  switch (input.type) {
    case 'text':
      return {
        ...base,
        type: 'text',
        text: { preview_url: false, body: input.content.text || '' },
      };
    case 'image':
      return {
        ...base,
        type: 'image',
        image: { link: input.content.mediaUrl, caption: input.content.caption },
      };
    case 'video':
      return {
        ...base,
        type: 'video',
        video: { link: input.content.mediaUrl, caption: input.content.caption },
      };
    case 'audio':
      return {
        ...base,
        type: 'audio',
        audio: { link: input.content.mediaUrl },
      };
    case 'document':
      return {
        ...base,
        type: 'document',
        document: {
          link: input.content.mediaUrl,
          caption: input.content.caption,
          filename: input.content.filename || 'document.pdf',
        },
      };
    case 'location':
      return {
        ...base,
        type: 'location',
        location: {
          latitude: input.content.latitude ?? 0,
          longitude: input.content.longitude ?? 0,
          name: input.content.locationName || 'Location',
          address: input.content.locationAddress || '',
        },
      };
    case 'interactive_buttons':
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: input.content.text || 'Please select an option:' },
          action: {
            buttons: (input.content.buttons || []).slice(0, 3).map((b) => ({
              type: 'reply',
              reply: { id: b.id, title: b.title.slice(0, 20) },
            })),
          },
        },
      };
    case 'interactive_list':
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: input.content.text || 'Select from the menu:' },
          action: {
            button: (input.content.listButtonText || 'Options').slice(0, 20),
            sections: input.content.listSections || [],
          },
        },
      };
    case 'template':
      return {
        ...base,
        type: 'template',
        template: {
          name: input.content.templateName,
          language: { code: input.content.templateLanguage || 'en_US' },
          components:
            input.content.templateParams && input.content.templateParams.length > 0
              ? [
                  {
                    type: 'body',
                    parameters: input.content.templateParams.map((text) => ({ type: 'text', text })),
                  },
                ]
              : [],
        },
      };
  }
}

export class WhatsAppCloudAdapter implements IntegrationAdapter {
  readonly provider = 'whatsapp' as const;

  async validateConnection(
    credentials: ProviderCredentials,
    mode: EnvironmentMode
  ): Promise<ConnectionValidationResult> {
    if (mode === 'test' && credentials.accessToken === 'TEST_SIMULATION_TOKEN') {
      return {
        valid: true,
        displayPhoneNumber: '+27 82 000 0000 (Simulated Test)',
        verifiedName: 'Konnector Test Sandbox',
        qualityRating: 'GREEN',
      };
    }

    if (!credentials.phoneNumberId || !credentials.accessToken) {
      return {
        valid: false,
        errorMessage: 'Missing Phone Number ID or Access Token.',
      };
    }

    const version = resolveGraphVersion(credentials.graphApiVersion);
    const url = `https://graph.facebook.com/${version}/${encodeURIComponent(credentials.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating`;

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
        },
      });
      const json = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        const err = (json.error as Record<string, unknown> | undefined)?.message;
        return {
          valid: false,
          errorMessage: typeof err === 'string' ? err : `Meta Graph API returned HTTP ${response.status}`,
        };
      }
      return {
        valid: true,
        displayPhoneNumber: String(json.display_phone_number || ''),
        verifiedName: String(json.verified_name || ''),
        qualityRating: String(json.quality_rating || 'UNKNOWN'),
      };
    } catch (err) {
      return {
        valid: false,
        errorMessage: err instanceof Error ? err.message : 'Network error reaching Meta Graph API',
      };
    }
  }

  async sendMessage(
    credentials: ProviderCredentials,
    input: OutboundMessageInput,
    mode: EnvironmentMode
  ): Promise<OutboundSendResult> {
    if (mode === 'test' && credentials.accessToken === 'TEST_SIMULATION_TOKEN') {
      return {
        success: true,
        providerMessageId: `wamid.sim_${crypto.randomBytes(10).toString('hex')}`,
        isSimulated: true,
        status: 'sent',
      };
    }

    if (!credentials.phoneNumberId || !credentials.accessToken) {
      return {
        success: false,
        isSimulated: false,
        status: 'failed',
        errorCode: 'MISSING_CREDENTIALS',
        errorMessage: 'WhatsApp Phone Number ID or Access Token is not configured.',
      };
    }

    const version = resolveGraphVersion(credentials.graphApiVersion);
    const url = `https://graph.facebook.com/${version}/${encodeURIComponent(credentials.phoneNumberId)}/messages`;
    const body = buildWhatsAppGraphPayload(input);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      const json = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        const metaErr = json.error as Record<string, unknown> | undefined;
        return {
          success: false,
          isSimulated: false,
          status: 'failed',
          rawStatusCode: response.status,
          errorCode: String(metaErr?.code || 'META_API_ERROR'),
          errorMessage: String(metaErr?.message || `Meta Graph API HTTP ${response.status}`),
        };
      }

      const messages = json.messages as { id?: string }[] | undefined;
      return {
        success: true,
        providerMessageId: messages?.[0]?.id || `wamid.${crypto.randomUUID()}`,
        isSimulated: false,
        status: 'sent',
        rawStatusCode: response.status,
      };
    } catch (err) {
      return {
        success: false,
        isSimulated: false,
        status: 'failed',
        errorCode: 'NETWORK_ERROR',
        errorMessage: err instanceof Error ? err.message : 'Failed to reach Meta Graph API',
      };
    }
  }

  parseWebhookPayload(payload: unknown): NormalizedInboundEvent[] {
    const events: NormalizedInboundEvent[] = [];
    if (!payload || typeof payload !== 'object') return events;
    const root = payload as { entry?: Array<{ changes?: Array<{ value?: Record<string, unknown> }> }> };
    if (!Array.isArray(root.entry)) return events;

    for (const entry of root.entry) {
      if (!Array.isArray(entry.changes)) continue;
      for (const change of entry.changes) {
        const value = change.value;
        if (!value || typeof value !== 'object') continue;
        const metadata = value.metadata as { phone_number_id?: string } | undefined;
        const phoneNumberId = metadata?.phone_number_id || '';
        const contacts = Array.isArray(value.contacts)
          ? (value.contacts as Array<{ wa_id?: string; profile?: { name?: string } }>)
          : [];

        if (Array.isArray(value.messages)) {
          for (const msg of value.messages as Array<Record<string, unknown>>) {
            const from = String(msg.from || '');
            const id = String(msg.id || crypto.randomUUID());
            const msgType = String(msg.type || 'text');
            const contact = contacts.find((c) => c.wa_id === from);
            let text: string | undefined;
            if (msgType === 'text') {
              text = String((msg.text as { body?: string } | undefined)?.body || '');
            } else if (msgType === 'button') {
              text = String((msg.button as { text?: string } | undefined)?.text || '');
            } else if (msgType === 'interactive') {
              const interactive = msg.interactive as { button_reply?: { title?: string }; list_reply?: { title?: string } } | undefined;
              text = interactive?.button_reply?.title || interactive?.list_reply?.title || '[Interactive reply]';
            } else {
              text = `[${msgType} attachment received]`;
            }

            const rawTs = Number(msg.timestamp);
            const timestampIso = Number.isFinite(rawTs)
              ? new Date(rawTs * 1000).toISOString()
              : new Date().toISOString();

            events.push({
              provider: 'whatsapp',
              providerEventId: id,
              phoneNumberId,
              from: from.startsWith('+') ? from : `+${from}`,
              contactName: contact?.profile?.name,
              type: (['text', 'image', 'video', 'audio', 'document', 'location'].includes(msgType)
                ? msgType
                : 'text') as NormalizedInboundEvent['type'],
              text,
              timestampIso,
            });
          }
        }

        if (Array.isArray(value.statuses)) {
          for (const st of value.statuses as Array<Record<string, unknown>>) {
            const wamid = String(st.id || '');
            const statusVal = String(st.status || '');
            if (['sent', 'delivered', 'read', 'failed'].includes(statusVal)) {
              events.push({
                provider: 'whatsapp',
                providerEventId: `status_${wamid}_${statusVal}`,
                phoneNumberId,
                from: String(st.recipient_id || ''),
                type: 'text',
                timestampIso: new Date().toISOString(),
                isStatusUpdate: true,
                statusUpdate: {
                  providerMessageId: wamid,
                  status: statusVal as 'sent' | 'delivered' | 'read' | 'failed',
                },
              });
            }
          }
        }
      }
    }

    return events;
  }
}

export const whatsappAdapter = new WhatsAppCloudAdapter();
