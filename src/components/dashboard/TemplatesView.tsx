import React, { useState } from 'react';
import { FileText, Plus } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { db } from '../../lib/firebase.ts';
import { logWorkspaceAudit, makeSafeId } from '../../lib/firestoreService.ts';
import { canManageIntegrationsAndKeys } from '../../shared/constants.ts';
import type { TemplateCategory } from '../../shared/types.ts';

export function TemplatesView() {
  const { activeWorkspace, activeRole, user, bundle, refreshBundle } = useApp();
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<TemplateCategory>('UTILITY');
  const [language, setLanguage] = useState('en_US');
  const [bodyText, setBodyText] = useState('Hello {{1}}, your booking {{2}} has been confirmed.');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!activeWorkspace) return null;
  const canEdit = canManageIntegrationsAndKeys(activeRole);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    const cleanName = name.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (cleanName.length < 2) {
      setError('Template name must use lowercase alphanumeric characters and underscores.');
      return;
    }
    setSaving(true);
    try {
      const id = makeSafeId('tpl');
      await setDoc(doc(db, 'workspaces', activeWorkspace.id, 'templates', id), {
        id,
        workspaceId: activeWorkspace.id,
        name: cleanName,
        category,
        language,
        bodyText: bodyText.trim(),
        status: activeWorkspace.environmentMode === 'test' ? 'APPROVED' : 'PENDING',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logWorkspaceAudit(activeWorkspace.id, 'template.created', 'template', `Created template ${cleanName}`, id);
      setName('');
      setShowCreate(false);
      await refreshBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create template.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Message Templates
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Required for WhatsApp business-initiated conversations outside the 24-hour customer service window.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 self-start"
          >
            <Plus className="w-4 h-4" />
            New Template
          </button>
        )}
      </div>

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
        >
          {error && <div className="text-xs text-red-600">{error}</div>}
          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Template Name (snake_case)</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="booking_confirmation"
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as TemplateCategory)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="UTILITY">UTILITY</option>
                <option value="MARKETING">MARKETING</option>
                <option value="AUTHENTICATION">AUTHENTICATION</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Language</label>
              <input
                type="text"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Body Text</label>
            <textarea
              rows={3}
              required
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300"
          >
            {saving ? 'Saving...' : 'Create Template'}
          </button>
        </form>
      )}

      <div className="grid md:grid-cols-2 gap-4">
        {bundle.templates.length === 0 ? (
          <div className="md:col-span-2 p-8 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
            No templates created yet. Create a utility or authentication template to test outbound notifications outside 24h windows.
          </div>
        ) : (
          bundle.templates.map((tpl) => (
            <div
              key={tpl.id}
              className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-sm font-semibold font-mono text-slate-900 dark:text-slate-100">
                  <FileText className="w-4 h-4 text-amber-600 dark:text-amber-300" />
                  {tpl.name}
                </div>
                <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{tpl.status}</span>
              </div>
              <div className="text-xs text-slate-500">
                {tpl.category} · {tpl.language}
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                {tpl.bodyText}
              </p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
