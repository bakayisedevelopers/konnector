import React, { useEffect, useState } from 'react';
import { reauthenticateWithPopup, signOut } from 'firebase/auth';
import { Download, Link2, Save, Trash2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';
import { auth, googleProvider } from '../../lib/firebase.ts';
import { logWorkspaceAudit, updateWorkspaceDetails } from '../../lib/firestoreService.ts';
import { canManageWorkspaceSettings } from '../../shared/constants.ts';
import type { CurrencyCode, EnvironmentMode } from '../../shared/types.ts';

export function SettingsView({ onLinkBakayise }: { onLinkBakayise: () => void }) {
  const { activeWorkspace, activeRole, user, bundle, refreshWorkspaces } = useApp();
  const [name, setName] = useState(activeWorkspace?.name || '');
  const [currency, setCurrency] = useState<CurrencyCode>(activeWorkspace?.currency || 'ZAR');
  const [environmentMode, setEnvironmentMode] = useState<EnvironmentMode>(activeWorkspace?.environmentMode || 'development');
  const [retentionDays, setRetentionDays] = useState(activeWorkspace?.dataRetentionDays || 365);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deletionRequestId, setDeletionRequestId] = useState<string | null>(null);
  const [deletionStatus, setDeletionStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!deletionRequestId) return;
    let finished = false;
    const checkStatus = async () => {
      if (finished || !auth.currentUser) return;
      try {
        const token = await auth.currentUser.getIdToken();
        const response = await fetch(`/api/deletion/requests/${deletionRequestId}`, { headers: { Authorization: `Bearer ${token}` } });
        if (!response.ok) return;
        const result = await response.json();
        setDeletionStatus(result.status);
        if (['completed', 'retry_required', 'queue_failed'].includes(result.status)) finished = true;
      } catch { /* Status polling is best-effort; the signed-in user can retry by reloading Settings. */ }
    };
    void checkStatus();
    const timer = window.setInterval(() => void checkStatus(), 5000);
    return () => window.clearInterval(timer);
  }, [deletionRequestId]);

  if (!activeWorkspace) return null;
  const canEdit = canManageWorkspaceSettings(activeRole);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedMsg(null);
    try {
      await updateWorkspaceDetails(activeWorkspace.id, {
        name: name.trim(),
        currency,
        environmentMode,
        dataRetentionDays: Number(retentionDays),
      });
      await logWorkspaceAudit(activeWorkspace.id, 'workspace.updated', 'workspace', 'Updated workspace settings & retention policy');
      await refreshWorkspaces();
      setSavedMsg('Workspace settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save workspace settings.');
    }
  };

  const handleExportData = () => {
    const exportPayload = {
      exportedAt: new Date().toISOString(),
      workspace: activeWorkspace,
      integrations: bundle.integrations,
      contacts: bundle.contacts,
      conversations: bundle.conversations,
      templates: bundle.templates,
      usageRecords: bundle.usageRecords,
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `konnector-${activeWorkspace.slug}-export.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteWorkspace = async () => {
    if (activeRole !== 'Owner') return;
    const confirmation = window.prompt(`This permanently deletes workspace data. Type the exact workspace name to continue: ${activeWorkspace.name}`);
    if (confirmation !== activeWorkspace.name || !auth.currentUser) return;
    try {
      await reauthenticateWithPopup(auth.currentUser, googleProvider);
      const token = await auth.currentUser.getIdToken(true);
      const response = await fetch(`/api/deletion/workspaces/${encodeURIComponent(activeWorkspace.id)}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.error?.message || 'Could not start workspace deletion.');
      setDeletionRequestId(result.requestId);
      setDeletionStatus(result.status);
      setSavedMsg(`Workspace deletion request ${result.requestId} has been queued.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request workspace deletion.');
    }
  };

  const handleDeleteAccount = async () => {
    if (!auth.currentUser) return;
    try {
      if (window.prompt('This removes your Konnector sign-in and memberships. Type DELETE MY ACCOUNT to continue.') !== 'DELETE MY ACCOUNT') return;
      await reauthenticateWithPopup(auth.currentUser, googleProvider);
      const token = await auth.currentUser.getIdToken(true);
      const response = await fetch('/api/deletion/account', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation: 'DELETE MY ACCOUNT' }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.error?.message || 'Could not delete account.');
      await signOut(auth);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete account.');
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Workspace Settings &amp; POPIA Controls
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Manage business configuration, data retention windows, data exports, and account lifecycle.
        </p>
      </div>

      {savedMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {savedMsg}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <section className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold">Bakayise account</h2>
          <p className="mt-1 max-w-xl text-xs leading-5 text-slate-600 dark:text-slate-400">
            Link this signed-in Konnector account to Bakayise. You’ll reauthenticate this account first; its user ID, workspace memberships, and roles stay in Konnector.
          </p>
        </div>
        <button
          type="button"
          onClick={onLinkBakayise}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
        >
          <Link2 className="h-3.5 w-3.5" /> Link account
        </button>
      </section>

      <form
        onSubmit={handleSave}
        className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
      >
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1">Workspace Name</label>
            <input
              type="text"
              disabled={!canEdit}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Reporting Currency</label>
            <select
              disabled={!canEdit}
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
            >
              <option value="ZAR">ZAR (South African Rand)</option>
              <option value="USD">USD (US Dollar)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Environment Mode</label>
            <select
              disabled={!canEdit}
              value={environmentMode}
              onChange={(e) => setEnvironmentMode(e.target.value as EnvironmentMode)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
            >
              <option value="development">Development</option>
              <option value="test">Test / Sandbox</option>
              <option value="production">Production</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">POPIA Data Retention (Days)</label>
            <input
              type="number"
              min={7}
              max={3650}
              disabled={!canEdit}
              value={retentionDays}
              onChange={(e) => setRetentionDays(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
            />
          </div>
        </div>

        {canEdit && (
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300"
          >
            <Save className="w-3.5 h-3.5" /> Save Settings
          </button>
        )}
      </form>

      <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
        <h2 className="text-sm font-semibold">Data Portability &amp; Lifecycle (POPIA)</h2>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Signed-in user: {user?.email}. Workspace deletion is queued for secure server-side erasure. Account deletion requires that you no longer own a workspace.
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleExportData}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" /> Export Workspace JSON
          </button>
          {activeRole === 'Owner' && (
            <button
              type="button"
              onClick={handleDeleteWorkspace}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg text-red-600 border border-red-200 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/30"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete Workspace
            </button>
          )}
          <button
            type="button"
            onClick={handleDeleteAccount}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg text-red-600 border border-red-200 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/30"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete User Account
          </button>
        </div>
        {deletionRequestId && (
          <p className="text-xs text-slate-600 dark:text-slate-400" role="status">
            Workspace deletion request: <code className="font-mono">{deletionRequestId}</code> · Status: {deletionStatus || 'checking'}
          </p>
        )}
      </div>
    </div>
  );
}
