import crypto from 'node:crypto';

export const META_WEBHOOK_TASK_QUEUE_NAME = 'processWebhookTask';
export const WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Read supported timestamp shapes without guessing at the source's unit. */
export function timestampToMillis(value: unknown): number | null {
  let millis: number | null = null;
  if (value instanceof Date) {
    millis = value.getTime();
  } else if (typeof value === 'number') {
    millis = Math.abs(value) < 1_000_000_000_000 ? value * 1000 : value;
  } else if (typeof value === 'string') {
    const normalized = value.trim();
    if (!normalized) return null;
    if (/^-?\d+(?:\.\d+)?$/.test(normalized)) {
      const numeric = Number(normalized);
      millis = Math.abs(numeric) < 1_000_000_000_000 ? numeric * 1000 : numeric;
    } else {
      const parsed = Date.parse(normalized);
      millis = Number.isFinite(parsed) ? parsed : null;
    }
  } else if (value && typeof value === 'object') {
    const timestamp = value as { toDate?: () => unknown; seconds?: unknown; nanoseconds?: unknown; _seconds?: unknown; _nanoseconds?: unknown };
    if (typeof timestamp.toDate === 'function') {
      try {
        const date = timestamp.toDate();
        millis = date instanceof Date ? date.getTime() : null;
      } catch {
        return null;
      }
    } else {
      const secondsValue = timestamp.seconds ?? timestamp._seconds;
      const nanosValue = timestamp.nanoseconds ?? timestamp._nanoseconds ?? 0;
      const seconds = typeof secondsValue === 'number' ? secondsValue : Number(secondsValue);
      const nanos = typeof nanosValue === 'number' ? nanosValue : Number(nanosValue);
      if (Number.isFinite(seconds) && Number.isFinite(nanos)) millis = seconds * 1000 + nanos / 1_000_000;
    }
  }
  if (!Number.isFinite(millis) || millis === null) return null;
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

/** Meta message timestamps are Unix seconds; tolerate millisecond test payloads too. */
export function parseMetaMessageTimestamp(value: unknown): Date | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const millis = timestampToMillis(value);
  return millis === null ? null : new Date(millis);
}

/** Derive the window from the newest verified inbound timestamp only. */
export function nextCustomerServiceWindow(
  direction: unknown,
  previousLastInboundAt: unknown,
  incomingTimestamp: unknown,
): { lastInboundAt: Date; customerServiceWindowExpiresAt: Date } | null {
  if (direction !== 'inbound') return null;
  const incomingMillis = timestampToMillis(incomingTimestamp);
  if (incomingMillis === null) return null;
  const previousMillis = timestampToMillis(previousLastInboundAt);
  const latestInboundMillis = previousMillis === null ? incomingMillis : Math.max(previousMillis, incomingMillis);
  return {
    lastInboundAt: new Date(latestInboundMillis),
    customerServiceWindowExpiresAt: new Date(latestInboundMillis + WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS),
  };
}

export function isCustomerServiceWindowActive(expiresAt: unknown, nowMillis = Date.now()): boolean {
  const expiryMillis = timestampToMillis(expiresAt);
  return expiryMillis !== null && expiryMillis > nowMillis;
}

export function metaWebhookCorrelationId(eventId: unknown): string {
  const value = typeof eventId === 'string' ? eventId : '';
  const hash = /^[a-f\d]{64}$/i.test(value)
    ? value.toLowerCase()
    : crypto.createHash('sha256').update(value || 'invalid-meta-webhook-event').digest('hex');
  return hash.slice(0, 16);
}

/** Firebase onTaskDispatched requires the event under the JSON `data` property. */
export function encodeMetaWebhookTaskBody(event: unknown): string {
  return Buffer.from(JSON.stringify({ data: event }), 'utf8').toString('base64');
}

export interface MetaContactCandidate {
  id: string;
  phone?: unknown;
  name?: unknown;
  updatedAt?: unknown;
}

export interface MetaConversationCandidate {
  id: string;
  integrationId?: unknown;
  contactId?: unknown;
  status?: unknown;
  lastMessageAt?: unknown;
  updatedAt?: unknown;
}

/** Normalize Meta's digit-only sender IDs and common stored phone formats to E.164. */
export function normalizeMetaPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/\D/g, '');
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  return `+${digits}`;
}

/** Firestore lookup values cover both current E.164 and legacy digit-only records. */
export function metaPhoneLookupVariants(value: unknown): string[] {
  const normalized = normalizeMetaPhone(value);
  return normalized ? [normalized, normalized.slice(1)] : [];
}

export function findMetaContactByPhone<T extends MetaContactCandidate>(
  contacts: T[],
  phone: unknown,
  preferredContactId?: string,
): T | undefined {
  const normalized = normalizeMetaPhone(phone);
  if (!normalized) return undefined;
  const matching = contacts.filter((contact) => normalizeMetaPhone(contact.phone) === normalized);
  if (preferredContactId) {
    const preferred = matching.find((contact) => contact.id === preferredContactId);
    if (preferred) return preferred;
  }
  matching.sort((a, b) => timeValue(b.updatedAt) - timeValue(a.updatedAt) || a.id.localeCompare(b.id));
  return matching[0];
}

function timeValue(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    const date = value.toDate();
    return date instanceof Date ? date.getTime() : 0;
  }
  return 0;
}

/** Reuse the newest active thread; if all threads are resolved, reopen the newest one. */
export function findMetaConversation<T extends MetaConversationCandidate>(
  conversations: T[],
  integrationId: string,
): T | undefined {
  const matching = conversations.filter((conversation) => conversation.integrationId === integrationId);
  matching.sort((a, b) => {
    const aActive = a.status === 'open' || a.status === 'pending' ? 1 : 0;
    const bActive = b.status === 'open' || b.status === 'pending' ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    return timeValue(b.lastMessageAt) - timeValue(a.lastMessageAt)
      || timeValue(b.updatedAt) - timeValue(a.updatedAt)
      || a.id.localeCompare(b.id);
  });
  return matching[0];
}
