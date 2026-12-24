import { describe, expect, it } from 'vitest';
import {
  billingAccountWorkspaceCollectionPath,
  monthWindowInSouthAfrica,
  previousMonthWindowInSouthAfrica,
  summarizeBillableMessages,
  timestampMillis,
} from '../functions/src/paygBilling.ts';

describe('PAYG billing calculations', () => {
  it('does not construct a Firestore billing path for an unlinked or malformed account ID', () => {
    expect(billingAccountWorkspaceCollectionPath('')).toBeNull();
    expect(billingAccountWorkspaceCollectionPath(undefined)).toBeNull();
    expect(billingAccountWorkspaceCollectionPath('not-a-billing-account')).toBeNull();
    expect(billingAccountWorkspaceCollectionPath('bac_0123456789abcdef01234567')).toBe('billing_accounts/bac_0123456789abcdef01234567/workspaces');
  });

  it('creates SAST month boundaries as UTC instants', () => {
    const window = monthWindowInSouthAfrica(new Date('2026-03-15T12:00:00.000Z'));
    expect(window.month).toBe('2026-03');
    expect(window.start.toISOString()).toBe('2026-02-28T22:00:00.000Z');
    expect(window.end.toISOString()).toBe('2026-03-31T22:00:00.000Z');
  });

  it('selects the preceding month correctly across a year boundary', () => {
    const window = previousMonthWindowInSouthAfrica(new Date('2026-01-01T00:30:00.000Z'));
    expect(window.month).toBe('2025-12');
    expect(window.start.toISOString()).toBe('2025-11-30T22:00:00.000Z');
    expect(window.end.toISOString()).toBe('2025-12-31T22:00:00.000Z');
  });

  it('handles Firestore timestamps, ISO timestamps and Unix seconds without mixing units', () => {
    const expected = Date.parse('2026-02-28T22:00:00.000Z');
    expect(timestampMillis(new Date(expected))).toBe(expected);
    expect(timestampMillis('2026-02-28T22:00:00.000Z')).toBe(expected);
    expect(timestampMillis(expected / 1000)).toBe(expected);
    expect(timestampMillis({ toDate: () => new Date(expected) })).toBe(expected);
  });

  it('counts unique real messages within the billable period and respects workspace link time', () => {
    const window = monthWindowInSouthAfrica(new Date('2026-03-15T12:00:00.000Z'));
    const linkedAt = new Date('2026-03-03T00:00:00.000Z');
    const records = [
      { documentId: 'in-1', data: { id: 'in-1', conversationId: 'c1', direction: 'inbound', status: 'delivered', createdAt: new Date('2026-03-03T01:00:00.000Z') } },
      { documentId: 'in-1-copy', data: { id: 'in-1', conversationId: 'c1', direction: 'inbound', status: 'delivered', createdAt: new Date('2026-03-03T01:00:00.000Z') } },
      { documentId: 'out-1', data: { id: 'out-1', conversationId: 'c1', direction: 'outbound', status: 'read', createdAt: new Date('2026-03-04T01:00:00.000Z') } },
      { documentId: 'failed', data: { id: 'failed', conversationId: 'c1', direction: 'outbound', status: 'failed', createdAt: new Date('2026-03-04T01:00:00.000Z') } },
      { documentId: 'simulated', data: { id: 'simulated', conversationId: 'c1', direction: 'inbound', status: 'delivered', isSimulated: true, createdAt: new Date('2026-03-04T01:00:00.000Z') } },
      { documentId: 'before-link', data: { id: 'before-link', conversationId: 'c1', direction: 'inbound', status: 'delivered', createdAt: new Date('2026-03-02T01:00:00.000Z') } },
      { documentId: 'before-month', data: { id: 'before-month', conversationId: 'c1', direction: 'inbound', status: 'delivered', createdAt: new Date('2026-02-28T21:59:59.000Z') } },
      { documentId: 'at-next-month', data: { id: 'at-next-month', conversationId: 'c1', direction: 'inbound', status: 'delivered', createdAt: window.end } },
    ];
    expect(summarizeBillableMessages(records, window, linkedAt)).toEqual({ inboundMessages: 1, outboundMessages: 1, amountCents: 24 });
  });

  it('excludes WhatsApp Business App echoes and imported history from Konnector usage', () => {
    const window = monthWindowInSouthAfrica(new Date('2026-03-15T12:00:00.000Z'));
    const records = [
      { documentId: 'cloud-in', data: { id: 'cloud-in', conversationId: 'c1', direction: 'inbound', status: 'delivered', origin: 'cloud_api', billable: true, createdAt: new Date('2026-03-03T01:00:00.000Z') } },
      { documentId: 'app-echo', data: { id: 'app-echo', conversationId: 'c1', direction: 'outbound', status: 'sent', origin: 'whatsapp_business_app', billable: false, createdAt: new Date('2026-03-03T02:00:00.000Z') } },
      { documentId: 'history-in', data: { id: 'history-in', conversationId: 'c1', direction: 'inbound', status: 'delivered', origin: 'whatsapp_business_app_history', billable: false, createdAt: new Date('2026-03-03T03:00:00.000Z') } },
      { documentId: 'explicit-nonbillable', data: { id: 'explicit-nonbillable', conversationId: 'c1', direction: 'outbound', status: 'sent', billable: false, createdAt: new Date('2026-03-03T04:00:00.000Z') } },
    ];
    expect(summarizeBillableMessages(records, window)).toEqual({ inboundMessages: 1, outboundMessages: 0, amountCents: 8 });
  });
});
