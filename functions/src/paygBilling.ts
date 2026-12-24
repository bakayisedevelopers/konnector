export const PAYG_MESSAGE_RATES_CENTS = Object.freeze({ inbound: 8, outbound: 16 });
const SOUTH_AFRICA_OFFSET_MS = 2 * 60 * 60 * 1000;

export function billingAccountWorkspaceCollectionPath(accountId: unknown): string | null {
  if (typeof accountId !== 'string' || !/^bac_[a-f0-9]{24}$/.test(accountId)) return null;
  return `billing_accounts/${accountId}/workspaces`;
}

export interface BillableMessageRecord {
  id?: unknown;
  conversationId?: unknown;
  direction?: unknown;
  status?: unknown;
  isSimulated?: unknown;
  /** Explicit false is used for WhatsApp Business app echoes and imported history. */
  billable?: unknown;
  origin?: unknown;
  createdAt?: unknown;
}

export interface MessageUsage {
  inboundMessages: number;
  outboundMessages: number;
  amountCents: number;
}

export interface MonthWindow {
  month: string;
  start: Date;
  end: Date;
}

export interface OutstandingInvoiceRecord {
  month?: unknown;
  amountCents?: unknown;
  status?: unknown;
}

export function summarizeOutstandingInvoices(invoices: OutstandingInvoiceRecord[]): { amountCents: number; months: string[] } {
  const amountsByMonth = new Map<string, number>();
  for (const invoice of invoices) {
    const month = typeof invoice.month === 'string' ? invoice.month : '';
    const status = typeof invoice.status === 'string' ? invoice.status : 'unpaid';
    const amount = Number(invoice.amountCents);
    if (!month || status === 'paid' || status === 'projected' || !Number.isSafeInteger(amount) || amount <= 0) continue;
    amountsByMonth.set(month, Math.max(amountsByMonth.get(month) || 0, amount));
  }
  const months = [...amountsByMonth.keys()].sort();
  return { amountCents: months.reduce((total, month) => total + (amountsByMonth.get(month) || 0), 0), months };
}

export class PaystackRequestError extends Error {
  readonly httpStatus: number;
  readonly providerCode: string | null;
  readonly providerMessage: string | null;

  constructor(httpStatus: number, providerCode: string | null = null, providerMessage: string | null = null) {
    super(`Paystack request failed with HTTP ${httpStatus}.`);
    this.name = 'PaystackRequestError';
    this.httpStatus = httpStatus;
    this.providerCode = providerCode;
    this.providerMessage = providerMessage;
  }
}

function sanitizePaystackDiagnostic(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const safe = value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/Bearer\s+\S+/gi, '[redacted credential]')
    .replace(/sk_(?:test|live)_[A-Za-z0-9_-]+/gi, '[redacted credential]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted email]')
    .replace(/konnector_[a-f0-9]{24}/gi, '[redacted reference]')
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, '[redacted value]')
    .replace(/\+?\d[\d ()-]{7,}\d/g, '[redacted number]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  return safe || null;
}

export async function paystackRequest(
  secretKey: string,
  endpoint: string,
  options: { method?: 'GET' | 'POST'; body?: Record<string, unknown> } = {},
): Promise<Record<string, unknown>> {
  if (!secretKey || !/^sk_(test|live)_/.test(secretKey)) throw new Error('Paystack server credential is unavailable.');
  const response = await fetch(`https://api.paystack.co/${endpoint.replace(/^\/+/, '')}`, {
    method: options.method || (options.body ? 'POST' : 'GET'),
    headers: {
      authorization: `Bearer ${secretKey}`,
      ...(options.body ? { 'content-type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok || payload.status !== true || !payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) {
    const code = typeof payload.code === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(payload.code)
      ? payload.code
      : null;
    throw new PaystackRequestError(response.status, code, sanitizePaystackDiagnostic(payload.message));
  }
  return payload.data as Record<string, unknown>;
}

export function timestampMillis(value: unknown): number | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.abs(value) < 100_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    const date = (value.toDate as () => unknown)();
    return date instanceof Date && Number.isFinite(date.getTime()) ? date.getTime() : null;
  }
  return null;
}

function southAfricaParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  return {
    year: Number(parts.find((part) => part.type === 'year')?.value),
    month: Number(parts.find((part) => part.type === 'month')?.value),
  };
}

export function monthWindowInSouthAfrica(date: Date): MonthWindow {
  const { year, month } = southAfricaParts(date);
  const start = new Date(Date.UTC(year, month - 1, 1) - SOUTH_AFRICA_OFFSET_MS);
  const end = new Date(Date.UTC(year, month, 1) - SOUTH_AFRICA_OFFSET_MS);
  return { month: `${year}-${String(month).padStart(2, '0')}`, start, end };
}

export function previousMonthWindowInSouthAfrica(date: Date): MonthWindow {
  const current = monthWindowInSouthAfrica(date);
  return monthWindowInSouthAfrica(new Date(current.start.getTime() - 1));
}

export function summarizeBillableMessages(
  records: Array<{ documentId?: string; data: BillableMessageRecord }>,
  window: Pick<MonthWindow, 'start' | 'end'>,
  linkedAt?: Date,
): MessageUsage {
  const usage: MessageUsage = { inboundMessages: 0, outboundMessages: 0, amountCents: 0 };
  const seen = new Set<string>();
  const lowerBound = Math.max(window.start.getTime(), linkedAt?.getTime() || 0);
  const upperBound = window.end.getTime();

  for (const record of records) {
    const message = record.data;
    if (message.isSimulated === true || message.billable === false ||
        message.origin === 'whatsapp_business_app' || message.origin === 'whatsapp_business_app_history' ||
        (message.direction !== 'inbound' && message.direction !== 'outbound')) continue;
    if (message.direction === 'outbound' && !['sent', 'delivered', 'read'].includes(String(message.status))) continue;
    if (message.direction === 'inbound' && message.status === 'failed') continue;
    const createdAt = timestampMillis(message.createdAt);
    if (createdAt === null || createdAt < lowerBound || createdAt >= upperBound) continue;
    const messageId = String(message.id || record.documentId || '');
    const dedupeKey = `${String(message.conversationId || '')}:${messageId}`;
    if (!messageId || seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    if (message.direction === 'inbound') {
      usage.inboundMessages += 1;
      usage.amountCents += PAYG_MESSAGE_RATES_CENTS.inbound;
    } else {
      usage.outboundMessages += 1;
      usage.amountCents += PAYG_MESSAGE_RATES_CENTS.outbound;
    }
  }
  return usage;
}

export function isSuccessfulPaystackCharge(data: Record<string, unknown>, amountCents: number, reference: string): boolean {
  return data.status === 'success' && data.currency === 'ZAR' && data.amount === amountCents && data.reference === reference;
}
