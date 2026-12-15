import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  isCustomerServiceWindowActive,
  nextCustomerServiceWindow,
  parseMetaMessageTimestamp,
  timestampToMillis as backendTimestampToMillis,
  WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS,
} from '../functions/src/metaMessageRouting.js';
import {
  CUSTOMER_SERVICE_WINDOW_MS,
  formatCustomerServiceWindow,
  timestampToDate,
} from '../src/lib/customerServiceWindow.ts';
import { isWithin24HourWindow } from '../server/adapters/whatsappAdapter.ts';

const component = readFileSync(new URL('../src/components/dashboard/UnifiedInboxView.tsx', import.meta.url), 'utf8');
const windowHelper = readFileSync(new URL('../src/lib/customerServiceWindow.ts', import.meta.url), 'utf8');
const functionsSource = readFileSync(new URL('../functions/src/index.ts', import.meta.url), 'utf8');

describe('24-hour WhatsApp customer service window', () => {
  const inboundMillis = Date.parse('2026-12-15T19:07:30.000Z');
  const inboundSeconds = inboundMillis / 1000;

  it('converts Meta Unix seconds, millisecond epochs, ISO strings, and Firestore Timestamp shapes', () => {
    const firestoreTimestamp = { seconds: inboundSeconds, nanoseconds: 250_000_000 };
    const timestampObject = { toDate: () => new Date(inboundMillis) };
    for (const value of [String(inboundSeconds), inboundMillis, new Date(inboundMillis).toISOString(), firestoreTimestamp, timestampObject]) {
      expect(backendTimestampToMillis(value)).toBe(inboundMillis + (value === firestoreTimestamp ? 250 : 0));
      expect(timestampToDate(value)?.getTime()).toBe(inboundMillis + (value === firestoreTimestamp ? 250 : 0));
    }
    expect(parseMetaMessageTimestamp(String(inboundSeconds))?.getTime()).toBe(inboundMillis);
    expect(parseMetaMessageTimestamp('not-a-timestamp')).toBeNull();
    expect(isWithin24HourWindow(timestampObject, inboundMillis - 1)).toBe(true);
  });

  it('opens for 24 hours from the Meta timestamp and expires at the exact boundary', () => {
    expect(CUSTOMER_SERVICE_WINDOW_MS).toBe(WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS);
    const window = nextCustomerServiceWindow('inbound', null, String(inboundSeconds));
    expect(window?.lastInboundAt.getTime()).toBe(inboundMillis);
    expect(window?.customerServiceWindowExpiresAt.getTime()).toBe(inboundMillis + 24 * 60 * 60 * 1000);
    expect(isCustomerServiceWindowActive(window?.customerServiceWindowExpiresAt, inboundMillis + 1)).toBe(true);
    expect(formatCustomerServiceWindow(window?.customerServiceWindowExpiresAt, inboundMillis + 1).active).toBe(true);
    expect(formatCustomerServiceWindow(window?.customerServiceWindowExpiresAt, inboundMillis + 1).label).toMatch(/^Open — \d+h \d+m remaining$/);
    expect(formatCustomerServiceWindow(window?.customerServiceWindowExpiresAt, inboundMillis + 1).expiryLabel).toMatch(/^Expires /);
    expect(isWithin24HourWindow(window?.customerServiceWindowExpiresAt, inboundMillis + 1)).toBe(true);
    expect(isCustomerServiceWindowActive(window?.customerServiceWindowExpiresAt, inboundMillis + 24 * 60 * 60 * 1000)).toBe(false);
    expect(isWithin24HourWindow(window?.customerServiceWindowExpiresAt, inboundMillis + 24 * 60 * 60 * 1000)).toBe(false);
    const expiredState = formatCustomerServiceWindow(window?.customerServiceWindowExpiresAt, inboundMillis + 24 * 60 * 60 * 1000);
    expect(expiredState).toMatchObject({
      active: false,
      label: 'Closed — approved template required',
    });
    expect(expiredState.expiryLabel).toMatch(/^Expired /);
  });

  it('refreshes from a newer inbound message but never shortens for an older or duplicate event', () => {
    const newerInbound = inboundMillis + 8 * 60 * 60 * 1000;
    const first = nextCustomerServiceWindow('inbound', new Date(inboundMillis), newerInbound);
    const older = nextCustomerServiceWindow('inbound', first?.lastInboundAt, inboundMillis - 60_000);
    const duplicate = nextCustomerServiceWindow('inbound', first?.lastInboundAt, newerInbound);
    expect(first?.lastInboundAt.getTime()).toBe(newerInbound);
    expect(older?.lastInboundAt.getTime()).toBe(newerInbound);
    expect(older?.customerServiceWindowExpiresAt.getTime()).toBe(newerInbound + 24 * 60 * 60 * 1000);
    expect(duplicate).toEqual(first);
    expect(functionsSource).toContain("nextCustomerServiceWindow('inbound', previousLastInboundAt, timestamp)");
    expect(functionsSource).toContain('transaction.get(conversationRef)');
  });

  it('does not open or extend the window for outbound messages', () => {
    expect(nextCustomerServiceWindow('outbound', null, inboundMillis)).toBeNull();
    expect(nextCustomerServiceWindow('status', new Date(inboundMillis), inboundMillis + 60_000)).toBeNull();
    expect(functionsSource).toContain('if (!isCustomerServiceWindowActive(conversation?.customerServiceWindowExpiresAt))');
  });

  it('subscribes to live conversation metadata and advances the countdown without a refresh', () => {
    expect(component).toContain('onSnapshot(conversationRef');
    expect(component).toContain('setInterval(refreshWindowClock, 15_000)');
    expect(component).toContain('formatCustomerServiceWindow(effectiveWindowData?.customerServiceWindowExpiresAt, windowNow)');
    expect(component).toContain('{windowState.expiryLabel}');
    expect(windowHelper).toContain('Closed — approved template required');
    expect(functionsSource).toContain('isCustomerServiceWindowActive(conversation.customerServiceWindowExpiresAt)');
  });
});
