export interface ExistingTemplateRecord {
  id: string;
  workspaceId: string;
  wabaId?: string;
  name: string;
  language: string;
  source?: string;
  providerTemplateId?: string | null;
}

export interface ProviderTemplateIdentity {
  workspaceId: string;
  wabaId: string;
  name: string;
  language: string;
  providerTemplateId: string;
  allowUnscopedDraft?: boolean;
}

export type TemplateReconciliationPlan =
  | { kind: 'canonical'; canonicalId: string; duplicateIds: string[]; matchedDraftId?: string }
  | { kind: 'ambiguous'; candidateIds: string[] }
  | { kind: 'new'; canonicalId: string; duplicateIds: [] };

/** Select one stable document for an exact workspace/WABA/template identity. */
export function planTemplateReconciliation(
  records: ExistingTemplateRecord[],
  incoming: ProviderTemplateIdentity,
  deterministicId: string,
): TemplateReconciliationPlan {
  const scoped = records.filter((record) => record.workspaceId === incoming.workspaceId &&
    record.name === incoming.name && record.language === incoming.language &&
    (record.wabaId === incoming.wabaId || (!record.wabaId && record.source !== 'meta' && incoming.allowUnscopedDraft === true)));
  const exactProvider = scoped.filter((record) => record.providerTemplateId === incoming.providerTemplateId && record.source === 'meta');
  const drafts = scoped.filter((record) => record.source !== 'meta' && !record.providerTemplateId);
  if (drafts.length > 1) return { kind: 'ambiguous', candidateIds: drafts.map((record) => record.id).sort() };

  // A unique draft is the canonical record. This preserves its stable ID and creation metadata.
  if (drafts.length === 1) {
    const canonicalId = drafts[0].id;
    return {
      kind: 'canonical',
      canonicalId,
      matchedDraftId: canonicalId,
      duplicateIds: scoped.filter((record) => record.id !== canonicalId && record.source === 'meta').map((record) => record.id).sort(),
    };
  }

  if (exactProvider.length > 1) return { kind: 'ambiguous', candidateIds: exactProvider.map((record) => record.id).sort() };
  if (exactProvider.length === 1) {
    const canonicalId = exactProvider[0].id;
    return {
      kind: 'canonical',
      canonicalId,
      duplicateIds: scoped.filter((record) => record.id !== canonicalId && record.source === 'meta').map((record) => record.id).sort(),
    };
  }

  const sameAsset = scoped.filter((record) => record.source === 'meta' && record.wabaId === incoming.wabaId);
  if (sameAsset.length > 1) return { kind: 'ambiguous', candidateIds: sameAsset.map((record) => record.id).sort() };
  if (sameAsset.length === 1) {
    const canonicalId = sameAsset[0].id;
    return { kind: 'canonical', canonicalId, duplicateIds: [] };
  }
  return { kind: 'new', canonicalId: deterministicId, duplicateIds: [] };
}
