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

export function extractNumberedBodyVariables(text: string): number[] {
  const found = new Set<number>();
  for (const match of text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) {
    const index = Number(match[1]);
    if (!Number.isSafeInteger(index) || index < 1 || index > 20) throw new Error('Body variables must use numbered placeholders from {{1}} to {{20}}.');
    found.add(index);
  }
  const indices = [...found].sort((left, right) => left - right);
  if (indices.some((index, offset) => index !== offset + 1)) throw new Error('Numbered body variables must be sequential, starting with {{1}}.');
  return indices;
}

export function sanitizeTemplateProviderText(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/\b((?:access_token|appsecret_proof|client_secret|client_access_token))\s*[:=]\s*[^\s&,;]+/gi, '$1=[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [redacted]')
    .replace(/\bEAA[A-Za-z0-9_-]{20,}\b/g, '[redacted token]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 500);
}

export function templateStatusFromProvider(value: unknown): 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED' | 'DISABLED' {
  const status = typeof value === 'string' ? value.toUpperCase() : '';
  if (status === 'APPROVED') return 'APPROVED';
  if (status === 'REJECTED') return 'REJECTED';
  if (status === 'PAUSED') return 'PAUSED';
  if (status === 'DISABLED' || status === 'DELETED') return 'DISABLED';
  return 'PENDING';
}

export function validateTemplateDraft(input: unknown): { name: string; language: string; category: string; components: unknown[]; bodyVariableExamples: Record<string, string> } {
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
  const variableIndices = extractNumberedBodyVariables(bodyText);
  const rawExamples = data.bodyVariableExamples && typeof data.bodyVariableExamples === 'object' && !Array.isArray(data.bodyVariableExamples)
    ? data.bodyVariableExamples as Record<string, unknown>
    : {};
  const bodyVariableExamples: Record<string, string> = {};
  const exampleValues: string[] = [];
  for (const index of variableIndices) {
    const rawExample = rawExamples[String(index)];
    const value = typeof rawExample === 'string' ? rawExample.trim() : '';
    if (!value || value.length > 100) throw new Error(`Add a sample value for body variable {{${index}}} (up to 100 characters).`);
    bodyVariableExamples[String(index)] = value;
    exampleValues.push(value);
  }
  const components: unknown[] = [];
  if (typeof data.headerText === 'string' && data.headerText.trim()) {
    if (data.headerText.length > 60) throw new Error('Template header is too long');
    components.push({ type: 'HEADER', format: 'TEXT', text: data.headerText.trim() });
  }
  components.push({ type: 'BODY', text: bodyText, ...(exampleValues.length ? { example: { body_text: [exampleValues] } } : {}) });
  if (typeof data.footerText === 'string' && data.footerText.trim()) {
    if (data.footerText.length > 60) throw new Error('Template footer is too long');
    components.push({ type: 'FOOTER', text: data.footerText.trim() });
  }
  return { name, language, category, components, bodyVariableExamples };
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
    Object.assign(publicError, {
      status: response.status,
      metaCode: error.code,
      metaSubcode: error.error_subcode,
      metaType: error.type,
    });
    throw publicError;
  }
  return json as T;
}

export function normalizeMetaTemplate(item: MetaTemplate): Record<string, unknown> {
  const components = Array.isArray(item.components) ? item.components : [];
  const body = components.find((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'BODY') as Record<string, unknown> | undefined;
  const header = components.find((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'HEADER') as Record<string, unknown> | undefined;
  const footer = components.find((part) => part && typeof part === 'object' && (part as Record<string, unknown>).type === 'FOOTER') as Record<string, unknown> | undefined;
  const bodyExample = body?.example && typeof body.example === 'object' ? body.example as Record<string, unknown> : {};
  const exampleRows: unknown[] = Array.isArray(bodyExample.body_text) ? bodyExample.body_text : [];
  const exampleValues: unknown[] = Array.isArray(exampleRows[0]) ? exampleRows[0] as unknown[] : [];
  const bodyVariableExamples = Object.fromEntries(exampleValues.flatMap((value, index) => typeof value === 'string' ? [[String(index + 1), value]] : []));
  return {
    providerTemplateId: item.id || '',
    name: item.name,
    language: item.language,
    category: item.category,
    status: templateStatusFromProvider(item.status),
    providerApprovalStatus: item.status,
    rejectionReason: sanitizeTemplateProviderText(item.rejected_reason),
    components,
    bodyText: typeof body?.text === 'string' ? body.text : '',
    headerText: typeof header?.text === 'string' ? header.text : '',
    footerText: typeof footer?.text === 'string' ? footer.text : '',
    ...(Object.keys(bodyVariableExamples).length ? { bodyVariableExamples } : {}),
  };
}
