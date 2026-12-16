import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Shield, UserMinus, UserPlus } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';
import { getBakayiseCentralAuth } from '../../lib/bakayiseBroker.ts';

type WorkspaceRole = 'Administrator' | 'Developer' | 'Agent' | 'Viewer';

interface Member {
  uid: string;
  email: string | null;
  displayName: string;
  role: string;
  isOwner: boolean;
}

interface MemberListResponse {
  workspace: { id: string; name: string };
  ownerUid: string;
  members: Member[];
}

const ROLES: WorkspaceRole[] = ['Developer', 'Agent', 'Viewer', 'Administrator'];
const MEMBERS_ENDPOINT = '/api/admin/meta-review/workspace-members';

export function MetaReviewWorkspaceAccess() {
  const { apiFetch } = useApp();
  const [data, setData] = useState<MemberListResponse | null>(null);
  const [identifier, setIdentifier] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('Developer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await apiFetch<MemberListResponse>(MEMBERS_ENDPOINT));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Meta Review workspace access.');
    }
  }, [apiFetch]);

  useEffect(() => { void load(); }, [load]);

  const grant = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const centralAuth = getBakayiseCentralAuth();
      await centralAuth?.authStateReady();
      const centralIdToken = await centralAuth?.currentUser?.getIdToken();
      const result = await apiFetch<{ action: string; member: Member }>(MEMBERS_ENDPOINT, {
        method: 'POST',
        body: JSON.stringify({ identifier: identifier.trim(), role, ...(centralIdToken ? { centralIdToken } : {}) }),
      });
      setNotice(result.action === 'unchanged'
        ? `${result.member.displayName} already has the ${role} role.`
        : `${result.member.displayName} now has the ${role} workspace role.`);
      setIdentifier('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workspace access could not be granted.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (member: Member) => {
    if (member.isOwner || !window.confirm(`Revoke ${member.displayName}'s access to ${data?.workspace.name || 'the Meta Review workspace'}?`)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`${MEMBERS_ENDPOINT}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ uid: member.uid }),
      });
      setNotice(`Workspace access was revoked for ${member.displayName}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workspace access could not be revoked.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-5 space-y-5 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#111a15] sm:p-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold tracking-tight text-slate-950 dark:text-white">Meta Review workspace access</h2>
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.13em] text-amber-800 dark:border-amber-300/15 dark:bg-amber-300/10 dark:text-amber-200">Internal test workspace</span>
          </div>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-500 dark:text-slate-400">
            {data ? <><strong className="text-slate-700 dark:text-slate-200">{data.workspace.name}</strong> · <span className="font-mono">{data.workspace.id}</span></> : 'Loading canonical workspace…'}
          </p>
          <p className="mt-2 max-w-3xl text-xs leading-5 text-slate-500 dark:text-slate-400">Grant existing, email-verified Konnector accounts or verified Bakayise Central accounts. Central-only members are mapped to their broker Konnector UID; no product password or Auth account is created here. This grants a role in this workspace only, not platform administrator access. Developer is the default role for template and integration operations. Administrator is limited to this workspace.</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={busy} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5">
          <RefreshCw className="h-3.5 w-3.5" /> Refresh members
        </button>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs leading-5 text-rose-800 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs leading-5 text-emerald-900 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-200">{notice}</div>}

      <form onSubmit={(event) => void grant(event)} className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-white/10 dark:bg-white/[0.025] sm:grid-cols-[minmax(0,1fr)_190px_auto] sm:items-end">
        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Konnector or Bakayise account email / Firebase UID
          <input required value={identifier} onChange={(event) => setIdentifier(event.target.value)} autoComplete="off" placeholder="person@example.com or Firebase UID" className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-normal outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 dark:border-white/10 dark:bg-[#0b110e]" />
        </label>
        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Workspace role
          <select value={role} onChange={(event) => setRole(event.target.value as WorkspaceRole)} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-[#0b110e]">
            {ROLES.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <button type="submit" disabled={busy || !data} className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-slate-700 disabled:cursor-wait disabled:opacity-50 dark:bg-lime-300 dark:text-slate-950 dark:hover:bg-lime-200">
          {busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}{busy ? 'Updating…' : 'Grant or update role'}
        </button>
      </form>

      <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-white/10">
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-700 dark:border-white/10 dark:bg-white/[0.025] dark:text-slate-200"><Shield className="h-3.5 w-3.5" />Current workspace members ({data?.members.length ?? 0})</div>
        {!data?.members.length ? <p className="px-4 py-5 text-xs text-slate-500">No workspace memberships are listed.</p> : (
          <ul className="divide-y divide-slate-100 dark:divide-white/10">
            {data.members.map((member) => (
              <li key={member.uid} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">{member.displayName}{member.isOwner && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[9px] uppercase tracking-wide text-slate-600 dark:bg-white/10 dark:text-slate-300">Owner</span>}</div>
                  <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400">{member.email || 'No email on membership'} · <span className="font-mono">{member.uid}</span></div>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <span className="rounded-full border border-slate-200 px-2.5 py-1 text-[10px] font-semibold text-slate-600 dark:border-white/10 dark:text-slate-300">{member.role}</span>
                  <button type="button" disabled={busy || member.isOwner} onClick={() => void revoke(member)} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-2.5 py-1.5 text-[10px] font-semibold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-rose-400/20 dark:text-rose-200 dark:hover:bg-rose-400/10" aria-label={`Revoke ${member.displayName} workspace access`}>
                    <UserMinus className="h-3 w-3" /> Revoke
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
