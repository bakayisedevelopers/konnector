import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { Building2, ExternalLink, LoaderCircle, LogOut, Mail, Phone, Plus, UserRound } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';
import {
  beginBakayiseProductSignIn,
  getBakayiseAccountProfile,
  getBakayiseCentralAuth,
  getBakayiseIdentity,
} from '../../lib/bakayiseBroker.ts';

type CentralProfile = Record<string, unknown>;
interface AccountBillingAccount {
  id: string;
  name: string;
  status: string;
  workspaces: Array<{ workspaceId: string; name: string }>;
}
const readText = (profile: CentralProfile, keys: string[]) => {
  for (const key of keys) {
    const value = profile[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
};

export function SettingsView() {
  const { user, logout, activeWorkspace, activeRole, workspaces, apiFetch } = useApp();
  const [centralUser, setCentralUser] = useState<FirebaseUser | null>(null);
  const [centralUid, setCentralUid] = useState('');
  const [profile, setProfile] = useState<CentralProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [billingAccounts, setBillingAccounts] = useState<AccountBillingAccount[]>([]);
  const [billingAccountsLoading, setBillingAccountsLoading] = useState(false);
  const [billingAccountError, setBillingAccountError] = useState('');
  const [billingAccountNotice, setBillingAccountNotice] = useState('');
  const [newBillingAccountName, setNewBillingAccountName] = useState('');
  const [workspaceChoices, setWorkspaceChoices] = useState<Record<string, string>>({});
  const [billingAction, setBillingAction] = useState(false);

  useEffect(() => {
    const auth = getBakayiseCentralAuth();
    if (!auth) {
      setLoading(false);
      setError('Bakayise Central account details are unavailable in this build.');
      return undefined;
    }
    return onAuthStateChanged(auth, setCentralUser, () => setCentralUser(null));
  }, []);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const identity = await getBakayiseIdentity(user);
      const uid = identity?.uid || '';
      setCentralUid(uid);
      if (!uid || centralUser?.uid !== uid) {
        setProfile(null);
        return;
      }
      const data = await getBakayiseAccountProfile(uid);
      setProfile(data);
      if (!data) setError('Bakayise Central did not return profile details for this linked account.');
    } catch {
      setProfile(null);
      setError('Konnector could not load your Bakayise Central profile. Try again.');
    } finally {
      setLoading(false);
    }
  }, [centralUser?.uid, user]);

  useEffect(() => { void loadProfile(); }, [loadProfile]);
  useEffect(() => {
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') void loadProfile(); };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [loadProfile]);

  const name = profile ? readText(profile, ['displayName', 'name', 'fullName']) || [readText(profile, ['firstName', 'givenName']), readText(profile, ['lastName', 'familyName'])].filter(Boolean).join(' ') : '';
  const email = profile ? readText(profile, ['email', 'emailAddress']) || centralUser?.email || '' : '';
  const phone = profile ? readText(profile, ['phoneNumber', 'phone', 'mobileNumber', 'mobile']) : '';
  const photo = profile ? readText(profile, ['photoURL', 'photoUrl', 'avatarUrl', 'profilePicture', 'picture']) : '';

  const editInCentral = () => {
    const centralUrl = new URL('https://bakayise.com/account/profile');
    centralUrl.searchParams.set('returnTo', window.location.href);
    window.location.assign(centralUrl.toString());
  };

  const canManageBillingAccounts = activeRole === 'Owner' || activeRole === 'Administrator';
  const loadBillingAccounts = useCallback(async () => {
    if (!activeWorkspace || !canManageBillingAccounts) {
      setBillingAccounts([]);
      return;
    }
    setBillingAccountsLoading(true);
    setBillingAccountError('');
    try {
      const result = await apiFetch<{ accounts: AccountBillingAccount[] }>(`/api/workspaces/${encodeURIComponent(activeWorkspace.id)}/billing/accounts`);
      setBillingAccounts(result.accounts || []);
    } catch (reason) {
      setBillingAccountError(reason instanceof Error ? reason.message : 'Billing accounts could not be loaded.');
    } finally {
      setBillingAccountsLoading(false);
    }
  }, [activeWorkspace, apiFetch, canManageBillingAccounts]);

  useEffect(() => { void loadBillingAccounts(); }, [loadBillingAccounts]);

  const createBillingAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeWorkspace || !newBillingAccountName.trim()) return;
    setBillingAction(true);
    setBillingAccountError('');
    setBillingAccountNotice('');
    try {
      const result = await apiFetch<{ id: string }>(`/api/workspaces/${encodeURIComponent(activeWorkspace.id)}/billing/accounts`, {
        method: 'POST', body: JSON.stringify({ name: newBillingAccountName.trim() }),
      });
      setNewBillingAccountName('');
      await loadBillingAccounts();
      window.location.assign(`/billing?accountId=${encodeURIComponent(result.id)}`);
    } catch (reason) {
      setBillingAccountError(reason instanceof Error ? reason.message : 'Billing account could not be created.');
    } finally { setBillingAction(false); }
  };

  const addWorkspaceToAccount = async (account: AccountBillingAccount) => {
    if (!activeWorkspace) return;
    const targetWorkspaceId = workspaceChoices[account.id] || '';
    if (!targetWorkspaceId) return;
    setBillingAction(true);
    setBillingAccountError('');
    setBillingAccountNotice('');
    try {
      await apiFetch(`/api/workspaces/${encodeURIComponent(activeWorkspace.id)}/billing/accounts/${encodeURIComponent(account.id)}/workspaces`, {
        method: 'POST', body: JSON.stringify({ targetWorkspaceId }),
      });
      setWorkspaceChoices((current) => ({ ...current, [account.id]: '' }));
      setBillingAccountNotice('Workspace moved to the selected billing account.');
      await loadBillingAccounts();
    } catch (reason) {
      setBillingAccountError(reason instanceof Error ? reason.message : 'Workspace could not be added to this billing account.');
    } finally { setBillingAction(false); }
  };

  const connectCentral = () => {
    try {
      beginBakayiseProductSignIn('signin');
    } catch {
      setError('Bakayise Central sign-in could not be opened. Please try again.');
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Account</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Your shared Bakayise Central profile and Konnector sign-in session.</p>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Bakayise Central profile</h2>
            <p className="mt-1 text-xs text-slate-500">These personal details come from the shared Central account.</p>
          </div>
          {centralUid && profile && <button type="button" onClick={editInCentral} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"><ExternalLink className="h-3.5 w-3.5" />Edit in Bakayise Central</button>}
        </div>

        {loading ? <div className="mt-5 flex items-center gap-2 text-sm text-slate-500"><LoaderCircle className="h-4 w-4 animate-spin" />Loading Central profile…</div> : error ? <div role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{error}</div> : null}

        {!loading && profile && centralUid && centralUser?.uid === centralUid && <>
          <div className="mt-5 flex items-center gap-3 rounded-lg bg-slate-50 p-4 dark:bg-slate-950">
            {photo && /^https?:\/\//i.test(photo) ? <img src={photo} alt="" className="h-12 w-12 rounded-full object-cover" referrerPolicy="no-referrer" /> : <span className="grid h-12 w-12 place-items-center rounded-full bg-white text-slate-500 dark:bg-slate-900"><UserRound className="h-5 w-5" /></span>}
            <div className="min-w-0"><div className="text-sm font-semibold">{name || 'Name not provided'}</div><div className="text-[11px] text-slate-500">Managed in Bakayise Central</div></div>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 items-center gap-3 rounded-lg bg-slate-50 p-3 dark:bg-slate-950"><Mail className="h-4 w-4 shrink-0 text-slate-500" /><div className="min-w-0"><div className="text-[11px] text-slate-500">Email</div><div className="truncate text-sm">{email || 'Not set in Central'}</div></div></div>
            <div className="flex min-w-0 items-center gap-3 rounded-lg bg-slate-50 p-3 dark:bg-slate-950"><Phone className="h-4 w-4 shrink-0 text-slate-500" /><div className="min-w-0"><div className="text-[11px] text-slate-500">Phone</div><div className="truncate text-sm">{phone || 'Not set in Central'}</div></div></div>
          </div>
        </>}

        {!loading && (!centralUid || centralUser?.uid !== centralUid) && <div className="mt-4 rounded-lg bg-slate-50 p-4 text-xs leading-5 text-slate-600 dark:bg-slate-950 dark:text-slate-300">
          Connect the Bakayise Central identity linked to this Konnector account to view shared profile details.
          <button type="button" onClick={connectCentral} className="mt-3 block rounded-lg bg-lime-400 px-3 py-2 font-semibold text-slate-950">Connect Bakayise Central</button>
        </div>}
      </section>

      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-sm font-semibold">Billing accounts</h2><p className="mt-1 text-xs text-slate-500">See which workspaces each account covers, create accounts, and move workspaces between accounts you own.</p></div>
          <button type="button" onClick={() => void loadBillingAccounts()} disabled={billingAccountsLoading || billingAction || !canManageBillingAccounts} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold dark:border-slate-700 disabled:opacity-50">Refresh</button>
        </div>
        {billingAccountError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">{billingAccountError}</div>}
        {billingAccountNotice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">{billingAccountNotice}</div>}
        {canManageBillingAccounts ? <>
          <form onSubmit={(event) => void createBillingAccount(event)} className="flex flex-col gap-2 sm:flex-row">
            <input required minLength={2} maxLength={100} value={newBillingAccountName} onChange={(event) => setNewBillingAccountName(event.target.value)} placeholder="New billing account name" aria-label="New billing account name" className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
            <button type="submit" disabled={billingAction || !newBillingAccountName.trim()} className="inline-flex items-center justify-center gap-2 rounded-lg bg-lime-400 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50"><Plus className="h-4 w-4" />Add billing account</button>
          </form>
          {billingAccountsLoading ? <p className="text-xs text-slate-500">Loading billing accounts…</p> : billingAccounts.length === 0 ? <p className="rounded-lg bg-slate-50 p-4 text-xs text-slate-600 dark:bg-slate-950 dark:text-slate-300">You do not own any billing accounts yet. Create one above to get started.</p> : <div className="space-y-3">
            {billingAccounts.map((account) => {
              const linkedIds = new Set(account.workspaces.map((item) => item.workspaceId));
              const availableWorkspaces = workspaces.filter((workspace) => !linkedIds.has(workspace.id));
              return <article key={account.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0"><h3 className="font-semibold">{account.name}</h3><p className="mt-1 text-xs text-slate-500">{account.status.replaceAll('_', ' ')} · {account.workspaces.length} {account.workspaces.length === 1 ? 'workspace' : 'workspaces'}</p></div>
                  <a href={`/billing?accountId=${encodeURIComponent(account.id)}`} className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">Billing details</a>
                </div>
                <div className="mt-3 space-y-2">{account.workspaces.length ? account.workspaces.map((item) => <div key={item.workspaceId} className="flex min-w-0 items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-950"><Building2 className="h-3.5 w-3.5 shrink-0 text-slate-500" /><span className="truncate">{item.name}</span></div>) : <p className="text-xs text-slate-500">No workspaces assigned yet.</p>}</div>
                {availableWorkspaces.length > 0 && <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <select value={workspaceChoices[account.id] || ''} onChange={(event) => setWorkspaceChoices((current) => ({ ...current, [account.id]: event.target.value }))} aria-label={`Choose workspace for ${account.name}`} className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"><option value="">Add or move a workspace…</option>{availableWorkspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}{workspace.billingAccountId ? ' · currently in another account' : ''}</option>)}</select>
                  <button type="button" onClick={() => void addWorkspaceToAccount(account)} disabled={billingAction || !workspaceChoices[account.id]} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold dark:border-slate-700 disabled:opacity-50">Add workspace</button>
                </div>}
              </article>;
            })}
          </div>}
        </> : <p className="rounded-lg bg-slate-50 p-4 text-xs text-slate-600 dark:bg-slate-950 dark:text-slate-300">Billing accounts can be managed by a workspace owner or administrator.</p>}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold">Konnector session</h2>
        <p className="mt-1 text-xs text-slate-500">Sign out of this Konnector product session. Your Bakayise Central account stays available to other products.</p>
        <button type="button" onClick={() => void logout()} className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"><LogOut className="h-4 w-4" />Sign out of Konnector</button>
      </section>
    </div>
  );
}
