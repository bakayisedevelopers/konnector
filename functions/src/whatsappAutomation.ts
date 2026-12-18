import crypto from 'node:crypto';

export type WhatsAppReplyMatchMode = 'any_text' | 'contains' | 'exact' | 'starts_with';

export interface WhatsAppReplyRuleLike {
  id?: unknown;
  enabled?: unknown;
  trigger?: unknown;
  actionType?: unknown;
  matchMode?: unknown;
  matchText?: unknown;
  replyText?: unknown;
  priority?: unknown;
  createdAt?: unknown;
}

function normalizedText(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase('en');
}

export function isConfiguredWhatsAppReplyRule(rule: WhatsAppReplyRuleLike): boolean {
  const matchMode = rule.matchMode || 'any_text';
  const matchText = typeof rule.matchText === 'string' ? rule.matchText.trim() : '';
  const replyText = typeof rule.replyText === 'string' ? rule.replyText.trim() : '';
  return rule.enabled === true && rule.trigger === 'message.received' && rule.actionType === 'auto_reply' &&
    ['any_text', 'contains', 'exact', 'starts_with'].includes(String(matchMode)) &&
    replyText.length > 0 && replyText.length <= 1000 &&
    (matchMode === 'any_text' || (matchText.length > 0 && matchText.length <= 100));
}

export function matchesWhatsAppReplyRule(rule: WhatsAppReplyRuleLike, incomingText: string): boolean {
  if (!isConfiguredWhatsAppReplyRule({ ...rule, enabled: true })) return false;
  const text = normalizedText(incomingText);
  if (!text) return false;
  const mode = String(rule.matchMode || 'any_text') as WhatsAppReplyMatchMode;
  if (mode === 'any_text') return true;
  const needle = normalizedText(typeof rule.matchText === 'string' ? rule.matchText : '');
  if (!needle) return false;
  if (mode === 'contains') return text.includes(needle);
  if (mode === 'exact') return text === needle;
  return text.startsWith(needle);
}

export function whatsappAutomationRunId(workspaceId: string, automationId: string, providerMessageId: string): string {
  return `run_${crypto.createHash('sha256').update(`${workspaceId}:${automationId}:${providerMessageId}`).digest('hex').slice(0, 40)}`;
}
