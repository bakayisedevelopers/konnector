import React, { useState } from 'react';
import { FileText, Pencil, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { auth, db } from '../../lib/firebase.ts';
import { logWorkspaceAudit, makeSafeId } from '../../lib/firestoreService.ts';
import { canManageIntegrationsAndKeys } from '../../shared/constants.ts';
import { isInternalMetaTestWorkspace, selectWorkspaceTemplates } from '../../lib/internalMetaWorkspace.ts';
import type { MessageTemplate, TemplateCategory } from '../../shared/types.ts';

function numberedVariables(text: string): number[] {
  const values = [...new Set([...text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((match) => Number(match[1])))].sort((a, b) => a - b);
  return values;
}

function examplesAreValid(text: string, examples: Record<string, string>): boolean {
  const indexes = numberedVariables(text);
  return indexes.every((index, offset) => index === offset + 1 && Boolean(examples[String(index)]?.trim()) && examples[String(index)].trim().length <= 100);
}

function previewBody(text: string, examples: Record<string, string>): string {
  return text.replace(/\{\{\s*(\d+)\s*\}\}/g, (_placeholder, rawIndex: string) => examples[rawIndex]?.trim() || `{{${rawIndex}}}`);
}

function statusStyle(status: string): string {
  switch (status.toUpperCase()) {
    case 'APPROVED': return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300';
    case 'PENDING': return 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300';
    case 'REJECTED': return 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300';
    case 'PAUSED': return 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300';
    case 'DISABLED': return 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
    default: return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
}

function statusLabel(status: string): string {
  const normalized = status.toUpperCase();
  return normalized === 'DRAFT' ? 'Draft' : normalized.charAt(0) + normalized.slice(1).toLowerCase();
}

export function TemplatesView() {
  const { activeWorkspace, activeRole, user, bundle, refreshBundle, verifiedInternalMetaWorkspaces, setActiveWorkspaceId } = useApp();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editingMetaId, setEditingMetaId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<TemplateCategory>('UTILITY');
  const [language, setLanguage] = useState('en_US');
  const [bodyText, setBodyText] = useState('Hello {{1}}, your booking {{2}} has been confirmed.');
  const [headerText, setHeaderText] = useState('');
  const [footerText, setFooterText] = useState('');
  const [examples, setExamples] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  if (!activeWorkspace) return null;
  const canEdit = canManageIntegrationsAndKeys(activeRole);
  const isReviewWorkspace = isInternalMetaTestWorkspace(activeWorkspace);
  const { integration, templates: visibleTemplates } = selectWorkspaceTemplates(activeWorkspace, bundle.integrations, bundle.templates);
  const internalTestIntegration = isReviewWorkspace ? integration : null;
  const isInternalTestIntegration = Boolean(internalTestIntegration && integration?.id === internalTestIntegration.id);
  const canonicalTestWorkspace = verifiedInternalMetaWorkspaces.length === 1 && verifiedInternalMetaWorkspaces[0].id !== activeWorkspace.id
    ? verifiedInternalMetaWorkspaces[0] : null;
  const apiPath = integration
    ? `/api/workspaces/${encodeURIComponent(activeWorkspace.id)}/integrations/${encodeURIComponent(integration.id)}/templates`
    : '';
  const variableIndexes = numberedVariables(bodyText);
  const sequenceInvalid = variableIndexes.some((index, offset) => index !== offset + 1);
  const examplesValid = examplesAreValid(bodyText, examples);

  const resetEditor = () => {
    setEditorOpen(false); setEditingDraftId(null); setEditingMetaId(null);
    setName(''); setCategory('UTILITY'); setLanguage('en_US');
    setBodyText('Hello {{1}}, your booking {{2}} has been confirmed.');
    setHeaderText(''); setFooterText(''); setExamples({});
  };

  const callMeta = async (path: string, method: string, body?: unknown) => {
    if (!auth.currentUser) throw new Error('Sign in again to manage templates.');
    const token = await auth.currentUser.getIdToken();
    const response = await fetch(path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = response.status === 204 ? null : await response.json().catch(() => ({}));
    if (!response.ok) {
      const diagnostic = result?.error?.diagnostic;
      const detail = diagnostic?.metaCode ? ` (Meta ${diagnostic.metaCode}${diagnostic.metaSubcode ? `/${diagnostic.metaSubcode}` : ''})` : '';
      throw new Error(`${result?.error?.message || 'Meta template request failed.'}${detail}`);
    }
    return result;
  };

  const syncMetaTemplates = async () => {
    if (!apiPath) return;
    setWorking(true); setError(null); setActionMessage(null);
    try {
      const result = await callMeta(apiPath, 'GET');
      await refreshBundle();
      setActionMessage(`Synchronized ${result.data.length} templates from Meta.`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to sync templates.'); }
    finally { setWorking(false); }
  };

  const submitDraft = async (template: MessageTemplate) => {
    if (!apiPath) return;
    setWorking(true); setError(null); setActionMessage(null);
    try {
      const result = await callMeta(apiPath, 'POST', template);
      await refreshBundle();
      setActionMessage(result?.data?.reconciledExisting
        ? `${template.name} was already present in Meta and has been linked to this draft.`
        : `Submitted ${template.name} to Meta for review. Its original draft record and metadata were retained.`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to submit template.'); }
    finally { setWorking(false); }
  };

  const beginEditDraft = (template: MessageTemplate) => {
    setEditingDraftId(template.id); setEditingMetaId(null); setName(template.name); setCategory(template.category);
    setLanguage(template.language); setBodyText(template.bodyText); setHeaderText(template.headerText || '');
    setFooterText(template.footerText || ''); setExamples(template.bodyVariableExamples || {});
    setError(null); setActionMessage(null); setEditorOpen(true);
  };

  const beginEditMeta = (template: MessageTemplate) => {
    setEditingDraftId(null); setEditingMetaId(template.id); setName(template.name); setCategory(template.category);
    setLanguage(template.language); setBodyText(template.bodyText); setHeaderText(template.headerText || '');
    setFooterText(template.footerText || ''); setExamples(template.bodyVariableExamples || {});
    setError(null); setActionMessage(null); setEditorOpen(true);
  };

  const saveEditor = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !examplesValid) {
      setError(sequenceInvalid ? 'Numbered variables must be sequential, starting with {{1}}.' : 'Add a sample value for every numbered body variable before saving.');
      return;
    }
    const cleanName = name.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (cleanName.length < 2) { setError('Template name must use lowercase alphanumeric characters and underscores.'); return; }
    setSaving(true); setError(null);
    try {
      if (editingMetaId) {
        if (!apiPath) throw new Error('Connect a WhatsApp integration before editing a rejected template.');
        await callMeta(`${apiPath}/${encodeURIComponent(editingMetaId)}`, 'PATCH', {
          bodyText: bodyText.trim(), headerText: headerText.trim(), footerText: footerText.trim(), bodyVariableExamples: examples,
        });
        await refreshBundle();
        setActionMessage(`Submitted corrected template ${name} to Meta for review.`);
      } else if (editingDraftId) {
        await updateDoc(doc(db, 'workspaces', activeWorkspace.id, 'templates', editingDraftId), {
          name: cleanName, category, language: language.trim(), bodyText: bodyText.trim(),
          headerText: headerText.trim(), footerText: footerText.trim(), bodyVariableExamples: examples,
          updatedAt: serverTimestamp(),
        });
        await logWorkspaceAudit(activeWorkspace.id, 'template.updated', 'template', `Updated draft ${cleanName}`, editingDraftId);
        await refreshBundle();
        setActionMessage(`Updated draft ${cleanName}.`);
      } else {
        const id = makeSafeId('tpl');
        await setDoc(doc(db, 'workspaces', activeWorkspace.id, 'templates', id), {
          id, workspaceId: activeWorkspace.id, name: cleanName, category, language: language.trim(),
          bodyText: bodyText.trim(), headerText: headerText.trim(), footerText: footerText.trim(),
          bodyVariableExamples: examples, ...(integration?.wabaId ? { wabaId: integration.wabaId } : {}),
          status: 'DRAFT', source: 'local', createdBy: user.uid,
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
        await logWorkspaceAudit(activeWorkspace.id, 'template.created', 'template', `Created template ${cleanName}`, id);
        await refreshBundle();
        setActionMessage(`Created draft ${cleanName}.`);
      }
      resetEditor();
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save template.'); }
    finally { setSaving(false); }
  };

  const deleteLocalDraft = async (template: MessageTemplate) => {
    if (!window.confirm(`Delete local draft “${template.name}”? This will not delete anything from Meta.`)) return;
    setWorking(true); setError(null); setActionMessage(null);
    try {
      await deleteDoc(doc(db, 'workspaces', activeWorkspace.id, 'templates', template.id));
      await logWorkspaceAudit(activeWorkspace.id, 'template.draft_deleted', 'template', `Deleted local draft ${template.name}`, template.id);
      await refreshBundle(); setActionMessage(`Deleted local draft ${template.name}.`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to delete local draft.'); }
    finally { setWorking(false); }
  };

  const deleteMetaTemplate = async (template: MessageTemplate) => {
    const confirmed = window.confirm(`Delete “${template.name}” from Meta? Meta may remove every language version with this name. This cannot be undone.`);
    if (!apiPath || !confirmed) return;
    setWorking(true); setError(null); setActionMessage(null);
    try {
      await callMeta(`${apiPath}/${encodeURIComponent(template.id)}`, 'DELETE', { confirmation: template.name });
      await refreshBundle(); setActionMessage(`Deleted ${template.name} from Meta and removed its synchronized records.`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to delete template from Meta.'); }
    finally { setWorking(false); }
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-4 sm:gap-5">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Message Templates</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">Required for WhatsApp business-initiated conversations outside the 24-hour customer service window.</p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {isInternalTestIntegration
              ? 'Internal Meta test integration. Only templates Meta has approved for this WABA can be sent, and test-recipient and consent checks still apply.'
              : 'Local drafts are saved in this workspace. Submit a draft to Meta for review, then synchronize the provider status before sending. Only Meta-approved templates can be sent.'}
          </p>
        </div>
        {canEdit && <button type="button" onClick={() => { resetEditor(); setEditorOpen(true); }} className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 self-start shrink-0"><Plus className="w-4 h-4" />New Template</button>}
      </div>

      {canEdit && <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
        <button type="button" onClick={() => void syncMetaTemplates()} disabled={!integration || working} className="inline-flex items-center gap-2 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-50 self-start"><RefreshCw className="w-3.5 h-3.5" />Sync Meta templates</button>
        {!integration && <span className="text-xs text-slate-500 break-words">{canonicalTestWorkspace
          ? <>The verified integration and synchronized templates are in {canonicalTestWorkspace.name}. <button type="button" className="underline" onClick={() => setActiveWorkspaceId(canonicalTestWorkspace.id)}>Switch workspace</button>.</>
          : isReviewWorkspace ? 'This review-workspace flag does not indicate a connected integration. No verified internal Meta integration is available in this workspace.' : 'Connect an approved WhatsApp integration to use Meta template operations.'}</span>}
      </div>}
      {error && <div role="alert" className="text-xs text-red-600 break-words">{error}</div>}
      {actionMessage && <div role="status" className="text-xs text-emerald-700 dark:text-emerald-400 break-words">{actionMessage}</div>}

      {editorOpen && <form onSubmit={(event) => void saveEditor(event)} className="p-4 sm:p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="font-semibold">{editingMetaId ? 'Correct rejected Meta template' : editingDraftId ? 'Edit local draft' : 'New local draft'}</h2>
          <button type="button" onClick={resetEditor} className="text-xs underline self-start">Cancel</button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <label className="block text-xs font-medium">Template name
            <input type="text" required disabled={Boolean(editingMetaId)} value={name} onChange={(event) => setName(event.target.value)} placeholder="booking_confirmation" className="mt-1 w-full min-w-0 px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60" />
          </label>
          <label className="block text-xs font-medium">Category
            <select disabled={Boolean(editingMetaId)} value={category} onChange={(event) => setCategory(event.target.value as TemplateCategory)} className="mt-1 w-full min-w-0 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"><option value="UTILITY">UTILITY</option><option value="MARKETING">MARKETING</option><option value="AUTHENTICATION">AUTHENTICATION</option></select>
          </label>
          <label className="block text-xs font-medium">Language
            <input disabled={Boolean(editingMetaId)} type="text" value={language} onChange={(event) => setLanguage(event.target.value)} className="mt-1 w-full min-w-0 px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60" />
          </label>
        </div>
        <label className="block text-xs font-medium">Header (optional)
          <input maxLength={60} type="text" value={headerText} onChange={(event) => setHeaderText(event.target.value)} className="mt-1 w-full min-w-0 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </label>
        <label className="block text-xs font-medium">Body text
          <textarea rows={4} required value={bodyText} onChange={(event) => setBodyText(event.target.value)} className="mt-1 w-full min-w-0 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </label>
        {sequenceInvalid && <p className="text-xs text-red-600">Numbered variables must be sequential, starting with {'{{1}}'}.</p>}
        {variableIndexes.length > 0 && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {variableIndexes.map((index) => <label key={index} className="block text-xs font-medium">Sample value for {'{{'}{index}{'}}'}
            <input maxLength={100} type="text" required value={examples[String(index)] || ''} onChange={(event) => setExamples((previous) => ({ ...previous, [String(index)]: event.target.value }))} placeholder={`Example for variable ${index}`} className="mt-1 w-full min-w-0 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </label>)}
        </div>}
        <label className="block text-xs font-medium">Footer (optional)
          <input maxLength={60} type="text" value={footerText} onChange={(event) => setFooterText(event.target.value)} className="mt-1 w-full min-w-0 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </label>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 min-w-0">
          <div className="text-[11px] uppercase tracking-wide text-slate-500 mb-2">Message preview</div>
          {headerText.trim() && <div className="font-semibold text-sm break-words">{headerText}</div>}
          <p className="text-sm whitespace-pre-wrap break-words">{previewBody(bodyText, examples)}</p>
          {footerText.trim() && <div className="text-xs text-slate-500 mt-2 break-words">{footerText}</div>}
        </div>
        <button type="submit" disabled={saving || sequenceInvalid || (variableIndexes.length > 0 && !examplesValid)} className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 disabled:opacity-50">{saving ? 'Saving…' : editingMetaId ? 'Correct and resubmit' : editingDraftId ? 'Save draft' : 'Create draft'}</button>
      </form>}

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-hidden grid auto-rows-max grid-cols-1 content-start items-start gap-4 pb-2 min-w-0 lg:grid-cols-2">
        {visibleTemplates.length === 0 ? <div className="lg:col-span-2 p-8 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">No templates created yet. Create a utility or authentication template to test outbound notifications outside 24h windows.</div> : visibleTemplates.map((template) => (
          <article key={template.id} className="self-start p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 min-w-0 overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 min-w-0">
              <div className="inline-flex items-start gap-2 text-sm font-semibold font-mono text-slate-900 dark:text-slate-100 min-w-0 break-all"><FileText className="w-4 h-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" /><span>{template.name}</span></div>
              <span className={`inline-flex self-start shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold ${statusStyle(template.status)}`}>{statusLabel(template.status)}</span>
            </div>
            <div className="text-xs text-slate-500">{template.category} · {template.language}</div>
            <p className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800 whitespace-pre-wrap break-words">{template.bodyText}</p>
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 text-xs min-w-0">
              <span className={template.source === 'meta' ? 'text-emerald-700 dark:text-emerald-400 break-words' : 'text-slate-500'}>{template.source === 'meta' ? `Meta template · ${template.providerApprovalStatus || template.status}` : 'Local draft'}</span>
              {template.rejectionReason && <span className="text-red-600 break-words">Meta reason: {template.rejectionReason}</span>}
            </div>
            {template.submissionError && typeof template.submissionError.message === 'string' && <p className="text-xs text-red-600 break-words">Last submission: {template.submissionError.message}</p>}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
              {canEdit && template.source !== 'meta' && template.status === 'DRAFT' && <>
                <button type="button" disabled={working || saving} onClick={() => beginEditDraft(template)} className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 disabled:opacity-50"><Pencil className="w-3.5 h-3.5" />Edit draft</button>
                <button type="button" disabled={!integration || working} onClick={() => void submitDraft(template)} className="inline-flex items-center gap-1.5 text-xs text-lime-700 dark:text-lime-400 disabled:opacity-50"><Send className="w-3.5 h-3.5" />Submit to Meta</button>
                <button type="button" disabled={working} onClick={() => void deleteLocalDraft(template)} className="inline-flex items-center gap-1.5 text-xs text-red-600 disabled:opacity-50"><Trash2 className="w-3.5 h-3.5" />Delete draft</button>
              </>}
              {canEdit && template.source === 'meta' && <>
                {template.status === 'REJECTED' && <button type="button" disabled={working || !integration} onClick={() => beginEditMeta(template)} className="text-xs text-slate-600 dark:text-slate-300 disabled:opacity-50">Correct and resubmit</button>}
                <button type="button" disabled={working || !integration} onClick={() => void deleteMetaTemplate(template)} className="inline-flex items-center gap-1.5 text-xs text-red-600 disabled:opacity-50"><Trash2 className="w-3.5 h-3.5" />Delete from Meta</button>
              </>}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
