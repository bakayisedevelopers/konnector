export interface MetaTemplate {
  id?: string;
  name: string;
  language: string;
  category: string;
  status: string;
  components?: unknown[];
  rejected_reason?: string;
  quality_score?: unknown;
}

export function validateTemplateDraft(input: unknown): { name: string; language: string; category: string; components: unknown[] } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid template payload');
  const data = input as Record<string, unknown>;
  const name = typeof data.name === 'string' ? data.name : '';
  const language = typeof data.language === 'string' ? data.language : 'en_US';
  const category = typeof data.category === 'string' ? data.category.toUpperCase() : '';
  const bodyText = typeof data.bodyText === 'string' ? data.bodyText.trim() : '';
  if (!/^[a-z0-9_]{2,128}$/.test(name) || !/^[a-z]{2,3}_[A-Z]{2}$/.test(language) ||
      !['UTILITY', 'MARKETING', 'AUTHENTICATION'].includes(category) || bodyText.length < 1 || bodyText.length > 1024) {
    throw new Error('Template name, language, category, or body is invalid');
  }
  const components: unknown[] = [];
  if (typeof data.headerText === 'string' && data.headerText.trim()) {
    if (data.headerText.length > 60) throw new Error('Template header is too long');
    components.push({ type: 'HEADER', format: 'TEXT', text: data.headerText.trim() });
  }
  components.push({ type: 'BODY', text: bodyText });
  if (typeof data.footerText === 'string' && data.footerText.trim()) {
    if (data.footerText.length > 60) throw new Error('Template footer is too long');
    components.push({ type: 'FOOTER', text: data.footerText.trim() });
  }
  return { name, language, category, components };
}

export async function metaGraphRequest<T = Record<string, unknown>>(
  url: string,
  token: string,
  init: RequestInit = {},
  request: typeof fetch = fetch,
): Promise<T> {
  const response = await request(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  const json = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const error = json.error && typeof json.error === 'object' ? json.error as Record<string, unknown> : {};
    const publicError = new Error(typeof error.message === 'string' ? error.message : `Meta API returned ${response.status}`);
    Object.assign(publicError, { status: response.status, metaCode: error.code, metaSubcode: error.error_subcode });
    throw publicError;
  }
  return json as T;
}

export function normalizeMetaTemplate(item: MetaTemplate): Record<string, unknown> {
  const components = Array.isArray(item.components) ? item.components : [];
  const body = components.find((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'BODY') as Record<string, unknown> | undefined;
  const header = components.find((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'HEADER') as Record<string, unknown> | undefined;
  const footer = components.find((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'FOOTER') as Record<string, unknown> | undefined;
  return {
    providerTemplateId: item.id || '',
    name: item.name,
    language: item.language,
    category: item.category,
    status: item.status === 'APPROVED' ? 'APPROVED' : item.status === 'REJECTED' ? 'REJECTED' : 'PENDING',
    providerApprovalStatus: item.status,
    rejectionReason: item.rejected_reason || '',
    components,
    bodyText: typeof body?.text === 'string' ? body.text : '',
    headerText: typeof header?.text === 'string' ? header.text : '',
    footerText: typeof footer?.text === 'string' ? footer.text : '',
  };
}
