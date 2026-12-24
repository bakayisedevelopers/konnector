import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, RefreshCw, ShieldCheck, UserPlus, X } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';
import type { Workspace } from '../../shared/types.ts';

interface SignupDiagnostics {
  mode: 'disabled' | 'internal_testing' | 'production';
  effectiveMode: string;
  envGates: Record<string, boolean>;
  appIdConfigured: boolean;
  appSecretAvailable: boolean;
  encryptionKeyAvailable: boolean;
  configurationIdConfigured: boolean;
  legacyHostedConfigurationIdConfigured: boolean;
  graphApiVersion: string;
  embeddedSignupVersion: string;
  sessionInfoVersion: string;
  configurationLookup: { status: string; compatibility?: string; loginType?: string; category?: string; httpStatus?: number; metaCode?: number; metaSubcode?: number; name?: string };
  webhookConfiguration: { status: string; callbackMatches?: boolean; requiredFields?: Record<string, boolean>; coexistenceFields?: Record<string, boolean>; coexistenceReady?: boolean; category?: string; httpStatus?: number; metaCode?: number; metaSubcode?: number };
  accessGrants: Array<{ id: string; uid: string; email: string; workspaceId: string; workspaceName: string; createdAt: string | null }>;
  sessions: Array<{ status: string; connectionMethod: string; workspaceId: string; userUid: string; stage: string; errorCategory: string | null; httpStatus: number | null; metaCode: number | null; metaSubcode: number | null; createdAt: string | null }>;
  connections: Array<{ integrationId: string; workspaceId: string; status: string; connectionMethod: string; coexistenceStatus: string; coexistenceContactsSyncStatus: string; coexistenceHistorySyncStatus: string; healthStatus: string; credentialStatus: string; webhookSubscriptionStatus: string; templateSyncStatus: string; credentialsExpireAt: string | null }>;
}

export function MetaEmbeddedSignupAdmin({ workspaces }: { workspaces: Workspace[] }) {
  const { apiFetch } = useApp();
  const [data, setData] = useState<SignupDiagnostics | null>(null);
  const [workspaceId, setWorkspaceId] = useState('');
  const [uid, setUid] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setError(null);
    try { setData(await apiFetch<SignupDiagnostics>('/api/admin/meta/embedded-signup/diagnostics')); }
    catch (err) { setError(err instanceof Error ? err.message : 'Embedded Signup diagnostics are unavailable.'); }
  }, [apiFetch]);
  useEffect(() => { void reload(); }, [reload]);

  const setMode = async (mode: 'disabled' | 'internal_testing') => {
    setBusy(true); setError(null); setNotice(null);
    try {
      await apiFetch('/api/admin/meta/embedded-signup/settings', { method: 'POST', body: JSON.stringify({ mode }) });
      setNotice(mode === 'disabled' ? 'Internal Embedded Signup is disabled.' : 'Internal test mode was enabled. Only allowlisted users in active test workspaces can start signup.');
      await reload();
    } catch (err) { setError(err instanceof Error ? err.message : 'The mode could not be changed.'); }
    finally { setBusy(false); }
  };

  const addGrant = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null); setNotice(null);
    try {
      await apiFetch('/api/admin/meta/embedded-signup/access', { method: 'POST', body: JSON.stringify({ uid: uid.trim(), workspaceId }) });
      setUid(''); setNotice('Internal signup access granted. Workspace membership and roles were not changed.'); await reload();
    } catch (err) { setError(err instanceof Error ? err.message : 'Access could not be granted.'); }
    finally { setBusy(false); }
  };

  const revoke = async (grantId: string) => {
    setBusy(true); setError(null); setNotice(null);
    try { await apiFetch(`/api/admin/meta/embedded-signup/access/${encodeURIComponent(grantId)}`, { method: 'DELETE' }); setNotice('Internal signup access revoked.'); await reload(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Access could not be revoked.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#111a15]">
        <div className="flex items-start justify-between gap-3"><div className="flex items-start gap-3"><span className="rounded-lg bg-lime-100 p-2 text-emerald-800 dark:bg-lime-300/10 dark:text-lime-200"><ShieldCheck className="h-4 w-4" /></span><div><h3 className="text-sm font-semibold">Meta Embedded Signup controls</h3><p className="mt-1 text-xs leading-5 text-slate-500">Internal testing can only be enabled after all server gates and Meta configuration are ready. Production remains disabled pending business verification and App Review.</p></div></div><button type="button" onClick={() => void reload()} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold dark:border-white/10"><RefreshCw className="h-3.5 w-3.5" />Refresh</button></div>
        {error && <p role="alert" className="mt-4 flex items-center gap-2 rounded-lg bg-rose-50 p-3 text-xs text-rose-800 dark:bg-rose-950/30 dark:text-rose-200"><AlertTriangle className="h-4 w-4" />{error}</p>}
        {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">{notice}</p>}
        {data && <>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {[['Effective mode', data.effectiveMode], ['Meta App ID', data.appIdConfigured ? 'Configured' : 'Missing'], ['Embedded Signup', data.embeddedSignupVersion], ['Session info', data.sessionInfoVersion], ['v4 signup config', data.configurationIdConfigured ? 'Configured' : 'Missing'], ['Meta app secret', data.appSecretAvailable ? 'Available server-side' : 'Missing'], ['Encryption key', data.encryptionKeyAvailable ? 'Available server-side' : 'Missing'], ['Graph API', data.graphApiVersion]].map(([label, value]) => <div key={label} className="rounded-lg border border-slate-200 p-3 dark:border-white/10"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 text-xs font-semibold">{value}</p></div>)}
          </div>
          <p className="mt-2 text-[10px] text-slate-500">Legacy hosted config: {data.legacyHostedConfigurationIdConfigured ? 'configured, not used by the JS SDK flow' : 'not configured'}</p>
          <div className="mt-3 rounded-lg border border-slate-200 p-3 text-xs dark:border-white/10"><p className="font-semibold">Meta configuration lookup: {data.configurationLookup.status.replaceAll('_', ' ')}</p><p className="mt-1 text-[11px] leading-5 text-slate-500">{data.configurationLookup.compatibility || 'The current configuration has not been checked against Meta.'} {data.configurationLookup.loginType ? `Login type: ${data.configurationLookup.loginType}.` : ''}</p>{data.configurationLookup.category && <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">Meta error {data.configurationLookup.metaCode ?? '—'} / {data.configurationLookup.metaSubcode ?? '—'} · {data.configurationLookup.category}</p>}</div>
          <div className="mt-3 rounded-lg border border-slate-200 p-3 text-xs dark:border-white/10"><p className="font-semibold">Meta app webhook: {data.webhookConfiguration.status.replaceAll('_', ' ')}</p><p className="mt-1 text-[11px] text-slate-500">Callback {data.webhookConfiguration.callbackMatches ? 'matches' : 'not confirmed'} · standard: {Object.entries(data.webhookConfiguration.requiredFields || {}).map(([field, ok]) => `${field} ${ok ? '✓' : '✕'}`).join(' · ') || 'fields unavailable'}</p><p className="mt-1 text-[11px] text-slate-500">Coexistence: {Object.entries(data.webhookConfiguration.coexistenceFields || {}).map(([field, ok]) => `${field} ${ok ? '✓' : '✕'}`).join(' · ') || 'fields unavailable'}</p></div>
          <div className="mt-3 flex flex-wrap gap-2">{Object.entries(data.envGates).map(([key, value]) => <span key={key} className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${value ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-400/10 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-400'}`}>{key.replaceAll(/([A-Z])/g, ' $1')}: {value ? 'on' : 'off'}</span>)}</div>
          <div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={busy || data.effectiveMode === 'internal_testing'} onClick={() => void setMode('internal_testing')} className="inline-flex items-center gap-2 rounded-lg bg-lime-400 px-4 py-2 text-xs font-bold text-slate-950 disabled:opacity-50"><Check className="h-4 w-4" />Enable internal testing</button><button type="button" disabled={busy || data.mode === 'disabled'} onClick={() => void setMode('disabled')} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold dark:border-white/10">Disable</button><span className="self-center text-[11px] text-slate-500">Production cannot be enabled here.</span></div>
        </>}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#111a15]"><h3 className="text-sm font-semibold">Allow a user and test workspace</h3><p className="mt-1 text-xs leading-5 text-slate-500">The user must already be a verified Firebase user and an Owner, Administrator, or Developer in an active test workspace. This does not add membership or grant platform admin access.</p><form onSubmit={(event) => void addGrant(event)} className="mt-4 space-y-3"><label className="block text-xs font-medium">Firebase UID<input required value={uid} onChange={(event) => setUid(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" /></label><label className="block text-xs font-medium">Internal test workspace<select required value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"><option value="">Select an active test workspace</option>{workspaces.filter((workspace) => workspace.isReviewWorkspace && workspace.environmentMode === 'test' && workspace.status === 'active').map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name} · {workspace.id}</option>)}</select></label><button type="submit" disabled={busy || !uid.trim() || !workspaceId} className="inline-flex items-center gap-2 rounded-lg bg-lime-400 px-4 py-2 text-xs font-bold text-slate-950 disabled:opacity-50"><UserPlus className="h-4 w-4" />Grant internal signup access</button></form>
          <div className="mt-5 divide-y divide-slate-100 dark:divide-white/10">{data?.accessGrants.map((grant) => <div key={grant.id} className="flex items-center justify-between gap-3 py-3 text-xs"><div className="min-w-0"><p className="truncate font-semibold">{grant.email || grant.uid}</p><p className="truncate text-[10px] text-slate-500">{grant.workspaceName || grant.workspaceId} · {grant.uid}</p></div><button type="button" disabled={busy} onClick={() => void revoke(grant.id)} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-[10px] font-semibold text-rose-700 dark:border-rose-900 dark:text-rose-300"><X className="h-3 w-3" />Revoke</button></div>)}</div>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#111a15]"><h3 className="text-sm font-semibold">Recent signup sessions</h3><p className="mt-1 text-xs leading-5 text-slate-500">Sanitized session state and stage only. Authorization codes and customer tokens are never shown.</p><div className="mt-4 max-h-96 divide-y divide-slate-100 overflow-y-auto dark:divide-white/10">{data?.sessions.length ? data.sessions.map((item, index) => <div key={`${item.workspaceId}-${item.userUid}-${item.createdAt}-${index}`} className="py-3"><div className="flex items-center justify-between gap-3"><span className="text-xs font-semibold">{item.status.replaceAll('_', ' ')}</span><span className="text-[10px] text-slate-500">{item.stage.replaceAll('_', ' ')}</span></div><p className="mt-1 truncate text-[10px] text-slate-500">{item.connectionMethod.replaceAll('_', ' ')} · {item.workspaceId} · {item.userUid}</p>{item.errorCategory && <p className="mt-1 text-[10px] text-amber-700 dark:text-amber-300">{item.errorCategory} · HTTP {item.httpStatus ?? '—'} · Meta {item.metaCode ?? '—'}/{item.metaSubcode ?? '—'}</p>}</div>) : <p className="py-4 text-xs text-slate-500">No signup sessions recorded.</p>}</div><h4 className="mt-5 text-xs font-semibold">Connection health</h4><div className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto dark:divide-white/10">{data?.connections.length ? data.connections.map((item) => <div key={`${item.workspaceId}-${item.integrationId}`} className="py-2 text-[10px]"><p className="truncate font-semibold">{item.workspaceId} · {item.integrationId}</p><p className="mt-1 text-slate-500">{item.status} · {item.connectionMethod.replaceAll('_', ' ')} · coexistence {item.coexistenceStatus} · contacts {item.coexistenceContactsSyncStatus} · history {item.coexistenceHistorySyncStatus}</p><p className="mt-1 text-slate-500">{item.healthStatus} · credentials {item.credentialStatus} · WABA subscription {item.webhookSubscriptionStatus} · templates {item.templateSyncStatus}</p></div>) : <p className="py-2 text-[10px] text-slate-500">No Embedded Signup integrations.</p>}</div></section>
      </div>
    </div>
  );
}
