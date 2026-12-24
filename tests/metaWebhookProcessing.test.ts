import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  encodeMetaWebhookTaskBody,
  findMetaContactByPhone,
  findMetaConversation,
  META_WEBHOOK_TASK_QUEUE_NAME,
  metaPhoneLookupVariants,
  metaWebhookCorrelationId,
  normalizeMetaPhone,
} from '../functions/src/metaMessageRouting.js';
import { extractMetaChanges } from '../functions/src/metaHostedSignup.js';

const firestoreIndexes = JSON.parse(readFileSync(new URL('../firestore.indexes.json', import.meta.url), 'utf8')) as {
  indexes: Array<{ collectionGroup: string; queryScope: string; fields: Array<{ fieldPath: string; order?: string }> }>;
};

describe('Meta webhook routing', () => {
  it('uses the Cloud Tasks queue managed by the processWebhookTask function', () => {
    expect(META_WEBHOOK_TASK_QUEUE_NAME).toBe('processWebhookTask');
  });

  it('defines the collection-group index required to resolve WhatsApp integrations', () => {
    const integrationIndex = firestoreIndexes.indexes.find((index) => index.collectionGroup === 'integrations');
    expect(integrationIndex).toBeDefined();
    expect(integrationIndex?.queryScope).toBe('COLLECTION_GROUP');
    expect(integrationIndex?.fields.map((field) => field.fieldPath)).toEqual(['provider', 'wabaId', 'phoneNumberId']);
  });

  it('encodes task payloads in the Firebase onTaskDispatched data envelope', () => {
    const event = { id: 'a'.repeat(64), field: 'messages', value: { messages: [{ id: 'wamid.synthetic' }] } };
    const encoded = encodeMetaWebhookTaskBody(event);
    const decoded = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    expect(decoded).toEqual({ data: event });
    expect(Object.keys(decoded)).toEqual(['data']);
  });

  it('extracts Coexistence echo and history changes with stable workspace routing IDs', () => {
    const payload = { object: 'whatsapp_business_account', entry: [{ id: '123456', changes: [
      { field: 'smb_message_echoes', value: { metadata: { phone_number_id: '654321' }, message_echoes: [{ id: 'wamid.echo-1', to: '27820001111' }] } },
      { field: 'history', value: { metadata: { phone_number_id: '654321' }, history: [{ phase: 1 }] } },
    ] }] };
    const events = extractMetaChanges(payload);
    expect(events).toHaveLength(2);
    expect(events.map(({ field, wabaId, phoneNumberId }) => ({ field, wabaId, phoneNumberId }))).toEqual([
      { field: 'smb_message_echoes', wabaId: '123456', phoneNumberId: '654321' },
      { field: 'history', wabaId: '123456', phoneNumberId: '654321' },
    ]);
    expect(extractMetaChanges(payload).map((event) => event.id)).toEqual(events.map((event) => event.id));
  });

  it('produces a short stable correlation identifier from the event hash', () => {
    const eventId = 'abcdef0123456789'.repeat(4);
    expect(metaWebhookCorrelationId(eventId)).toBe('abcdef0123456789');
    expect(metaWebhookCorrelationId(eventId)).toHaveLength(16);
    expect(metaWebhookCorrelationId('not-a-hash')).toHaveLength(16);
  });

  it('normalizes Meta digit-only senders and common formatted phone values', () => {
    expect(normalizeMetaPhone('27821234567')).toBe('+27821234567');
    expect(normalizeMetaPhone('+27 (82) 123-4567')).toBe('+27821234567');
    expect(normalizeMetaPhone('0821234567')).toBeNull();
    expect(metaPhoneLookupVariants('27821234567')).toEqual(['+27821234567', '27821234567']);
  });

  it('matches an existing contact regardless of phone punctuation', () => {
    const contacts = [
      { id: 'other', phone: '+27 82 123 4567', updatedAt: '2026-12-15T18:00:00Z' },
      { id: 'thread-contact', phone: '+27821234567', updatedAt: '2026-12-15T17:00:00Z' },
    ];
    expect(findMetaContactByPhone(contacts, '27821234567')?.id).toBe('other');
    expect(findMetaContactByPhone(contacts, '27821234567', 'thread-contact')?.id).toBe('thread-contact');
  });

  it('reuses the newest active conversation for the same integration', () => {
    const conversations = [
      { id: 'resolved-latest', integrationId: 'integration-a', status: 'resolved', lastMessageAt: '2026-12-15T18:00:00Z' },
      { id: 'active-old', integrationId: 'integration-a', status: 'open', lastMessageAt: '2026-12-15T17:00:00Z' },
      { id: 'active-latest', integrationId: 'integration-a', status: 'pending', lastMessageAt: '2026-12-15T17:30:00Z' },
      { id: 'other-integration', integrationId: 'integration-b', status: 'open', lastMessageAt: '2026-12-15T19:00:00Z' },
    ];
    expect(findMetaConversation(conversations, 'integration-a')?.id).toBe('active-latest');
  });

  it('reopens the newest resolved conversation when there is no active thread', () => {
    const conversations = [
      { id: 'resolved-old', integrationId: 'integration-a', status: 'resolved', lastMessageAt: '2026-12-14T10:00:00Z' },
      { id: 'resolved-new', integrationId: 'integration-a', status: 'resolved', lastMessageAt: '2026-12-15T10:00:00Z' },
    ];
    expect(findMetaConversation(conversations, 'integration-a')?.id).toBe('resolved-new');
  });
});
