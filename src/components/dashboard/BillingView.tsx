import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, CreditCard, LoaderCircle, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';

interface BillingMonth {
  month: string;
  inboundMessages: number;
  outboundMessages: number;
  amountCents: number;
  status: string;
}

interface PaymentMethod {
  id: string;
  label: string;
  brand: string;
  last4: string;
  expiryMonth: number;
  expiryYear: number;
  role: 'primary' | 'secondary' | string;
  status: string;
}

interface BillingAccount {
  id: string;
  name: string;
  status: string;
  billingEnabled: boolean;
  canManageAccount: boolean;
  paymentMethods: PaymentMethod[];
  workspaces: Array<{ workspaceId: string; name: string; canManageWorkspace?: boolean }>;
}

interface BillingAccountOption {
  id: string;
  name: string;
  status: string;
  billingEnabled: boolean;
  canManageAccount?: boolean;
  workspaces: Array<{ workspaceId: string; name: string; canManageWorkspace?: boolean }>;
}

interface BillingSummary {
  currency: 'ZAR';
  rates: { inbound: number; outbound: number };
  currentMonth: BillingMonth;
  totalDueCents: number;
  outstandingAmountCents: number;
  months: BillingMonth[];
  paymentCollectionEnabled: boolean;
  workspaceBillingStatus: string;
  billingAccount: BillingAccount | null;
}

const money = (cents: number) => `R ${(cents / 100).toFixed(2)}`;
const statusTone = (status: string) => status === 'paid' || status === 'active'
  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
  : status === 'failed' || status === 'past_due' || status === 'requires_action'
    ? 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300'
    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300';

export function BillingView() {
  const { activeWorkspace, apiFetch, workspaces } = useApp();
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [billingAccounts, setBillingAccounts] = useState<BillingAccountOption[]>([]);
  const [selectedBillingAccountId, setSelectedBillingAccountId] = useState('');
  const selectedBillingAccountRef = useRef(typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('accountId') || '');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [targetWorkspaceId, setTargetWorkspaceId] = useState('');

  const loadSummary = useCallback(async (requestedAccountId?: string) => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const list = await apiFetch<{ currentAccountId: string; accounts: BillingAccountOption[] }>(`/api/workspaces/${encodeURIComponent(activeWorkspace.id)}/billing/accounts`);
      const options = [...list.accounts];
      const currentSelection = selectedBillingAccountRef.current;
      const selected = requestedAccountId && options.some((account) => account.id === requestedAccountId)
        ? requestedAccountId
        : currentSelection && options.some((account) => account.id === currentSelection)
          ? currentSelection
          : list.currentAccountId || options[0]?.id || '';
      setBillingAccounts(options);
      selectedBillingAccountRef.current = selected;
      setSelectedBillingAccountId(selected);
      const selectedIsOwned = Boolean(selected && options.some((account) => account.id === selected && account.canManageAccount !== false));
      const query = selectedIsOwned ? `?accountId=${encodeURIComponent(selected)}` : '';
      const result = await apiFetch<BillingSummary>(`/api/workspaces/${encodeURIComponent(activeWorkspace.id)}/billing/summary${query}`);
      if (result.billingAccount && !options.some((account) => account.id === result.billingAccount?.id)) {
        options.unshift({
          id: result.billingAccount.id,
          name: result.billingAccount.name,
          status: result.billingAccount.status,
          billingEnabled: result.billingAccount.billingEnabled,
          canManageAccount: result.billingAccount.canManageAccount,
          workspaces: result.billingAccount.workspaces,
        });
        setBillingAccounts([...options]);
      }
      setSummary(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Billing information could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, apiFetch]);

  useEffect(() => { void loadSummary(); }, [loadSummary]);

  useEffect(() => {
    if (!activeWorkspace || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const reference = params.get('reference') || params.get('trxref');
    const paymentFlow = params.get('paystack');
    if (!['verify', 'verify_balance'].includes(paymentFlow || '') || !reference) return;
    let current = true;
    setBusy(true);
    setError(null);
    apiFetch<{ status: string; message?: string }>('/api/billing/paystack/verify', {
      method: 'POST', body: JSON.stringify({ reference }),
    }).then((result) => {
      if (!current) return;
      setNotice(result.message || (paymentFlow === 'verify_balance' ? 'Your outstanding payment was processed.' : 'Your card is ready for PAYG billing.'));
      void loadSummary();
    }).catch((reason) => {
      if (current) setError(reason instanceof Error ? reason.message : 'Paystack card verification could not be completed.');
    }).finally(() => {
      if (!current) return;
      setBusy(false);
      params.delete('paystack');
      params.delete('reference');
      params.delete('trxref');
      const next = `${window.location.pathname}${params.size ? `?${params.toString()}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', next);
    });
    return () => { current = false; };
  }, [activeWorkspace?.id, apiFetch, loadSummary]);

  const addCard = async () => {
    if (!billingContextWorkspaceId || !summary?.billingAccount?.canManageAccount) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiFetch<{ authorizationUrl: string }>(`/api/workspaces/${encodeURIComponent(billingContextWorkspaceId)}/billing/payment-methods`, { method: 'POST', body: JSON.stringify({}) });
      window.location.assign(result.authorizationUrl);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Card setup could not be started.');
      setBusy(false);
    }
  };

  const payOutstandingBalance = async () => {
    if (!billingContextWorkspaceId || !summary?.billingAccount?.canManageAccount || summary.outstandingAmountCents <= 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiFetch<{ authorizationUrl: string }>(`/api/workspaces/${encodeURIComponent(billingContextWorkspaceId)}/billing/outstanding-checkout`, {
        method: 'POST', body: JSON.stringify({}),
      });
      window.location.assign(result.authorizationUrl);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Outstanding balance payment could not be started.');
      setBusy(false);
    }
  };

  const setPrimary = async (methodId: string) => {
    if (!billingContextWorkspaceId) return;
    setBusy(true); setError(null);
    try {
      await apiFetch(`/api/workspaces/${encodeURIComponent(billingContextWorkspaceId)}/billing/payment-methods/${encodeURIComponent(methodId)}/primary`, { method: 'POST', body: JSON.stringify({}) });
      await loadSummary();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Primary card could not be changed.'); }
    finally { setBusy(false); }
  };

  const removeMethod = async (methodId: string) => {
    if (!billingContextWorkspaceId || !window.confirm('Remove this saved card from the billing account?')) return;
    setBusy(true); setError(null);
    try {
      await apiFetch(`/api/workspaces/${encodeURIComponent(billingContextWorkspaceId)}/billing/payment-methods/${encodeURIComponent(methodId)}`, { method: 'DELETE' });
      await loadSummary();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Card could not be removed.'); }
    finally { setBusy(false); }
  };

  const addWorkspace = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeWorkspace || !summary?.billingAccount || !targetWorkspaceId) return;
    setBusy(true); setError(null);
    try {
      await apiFetch(`/api/workspaces/${encodeURIComponent(activeWorkspace.id)}/billing/accounts/${encodeURIComponent(summary.billingAccount.id)}/workspaces`, {
        method: 'POST', body: JSON.stringify({ targetWorkspaceId }),
      });
      setTargetWorkspaceId('');
      setNotice('Workspace moved to this billing account.');
      await loadSummary();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Workspace could not be added to the billing account.'); }
    finally { setBusy(false); }
  };

  const removeWorkspace = async (targetId: string) => {
    if (!billingContextWorkspaceId || !window.confirm('Remove this workspace from the billing account? Messaging in that workspace will pause until another active billing account is attached.')) return;
    setBusy(true); setError(null);
    try {
      await apiFetch(`/api/workspaces/${encodeURIComponent(billingContextWorkspaceId)}/billing/workspaces/${encodeURIComponent(targetId)}`, { method: 'DELETE' });
      setNotice('Workspace removed from the billing account.');
      await loadSummary();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Workspace could not be removed.'); }
    finally { setBusy(false); }
  };

  const retryCollection = async () => {
    if (!billingContextWorkspaceId) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await apiFetch<{ status: string }>(`/api/workspaces/${encodeURIComponent(billingContextWorkspaceId)}/billing/collect`, { method: 'POST', body: JSON.stringify({}) });
      setNotice(result.status === 'active' ? 'Outstanding balance collected. PAYG messaging is active again.' : 'Payment could not be completed. Check the saved cards and try again.');
      await loadSummary();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Outstanding balance could not be collected.'); }
    finally { setBusy(false); }
  };

  const availableWorkspaces = useMemo(() => {
    const linked = new Set(summary?.billingAccount?.workspaces.map((item) => item.workspaceId) || []);
    return workspaces.filter((workspace) => !linked.has(workspace.id));
  }, [summary?.billingAccount?.workspaces, workspaces]);
  const billingContextWorkspaceId = useMemo(() => {
    const contextWorkspace = summary?.billingAccount?.workspaces.find((item) => item.canManageWorkspace && workspaces.some((workspace) => workspace.id === item.workspaceId));
    return contextWorkspace?.workspaceId || (summary?.billingAccount?.workspaces.some((item) => item.workspaceId === activeWorkspace?.id) ? activeWorkspace?.id || '' : '');
  }, [activeWorkspace?.id, summary?.billingAccount?.workspaces, workspaces]);

  if (!activeWorkspace) return null;
  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">PAYG billing</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">One billing account can cover several workspaces. WhatsApp usage is metered monthly and collected from its primary card, with the secondary card available as backup.</p>
        </div>
        <button type="button" onClick={() => void loadSummary()} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold dark:border-slate-700 disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">{notice}</div>}
      {busy && <div className="flex items-center gap-2 text-xs text-slate-500"><LoaderCircle className="h-4 w-4 animate-spin" /> Processing billing update…</div>}

      {loading && !summary ? <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">Loading billing information…</div> : summary && <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"><div className="text-xs text-slate-500">Total balance due</div><div className="mt-2 text-2xl font-bold tabular-nums">{money(summary.totalDueCents)}</div><div className="mt-1 text-xs text-slate-500">Unpaid charges plus current month estimate</div></div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"><div className="text-xs text-slate-500">Current month · {summary.currentMonth.month}</div><div className="mt-2 text-2xl font-bold tabular-nums">{money(summary.currentMonth.amountCents)}</div><div className="mt-1 text-xs text-slate-500">{summary.currentMonth.inboundMessages} inbound · {summary.currentMonth.outboundMessages} outbound</div></div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"><div className="flex items-center gap-2 text-xs text-slate-500"><CreditCard className="h-4 w-4" /> Per-message rates</div><div className="mt-2 text-sm font-semibold">R 0.08 inbound</div><div className="text-sm font-semibold">R 0.16 outbound</div><div className="mt-1 text-xs text-slate-500">South African rand per message</div></div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"><div className="text-xs text-slate-500">Workspace billing</div><div className="mt-2"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusTone(summary.workspaceBillingStatus)}`}>{summary.workspaceBillingStatus.replaceAll('_', ' ')}</span></div><div className="mt-2 text-xs text-slate-500">Messaging requires an active PAYG card.</div></div>
        </div>

        {summary.outstandingAmountCents > 0 && <section className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-300/20 dark:bg-amber-300/10 sm:flex-row sm:items-center sm:justify-between">
          <div><h2 className="text-sm font-semibold text-amber-950 dark:text-amber-100">Outstanding balance · {money(summary.outstandingAmountCents)}</h2><p className="mt-1 text-xs text-amber-900/80 dark:text-amber-100/75">Pay issued invoices now. The current month estimate is not included in this payment.</p></div>
          {summary.outstandingAmountCents >= 100
            ? summary.billingAccount?.canManageAccount && <button type="button" disabled={busy || !summary.paymentCollectionEnabled} onClick={() => void payOutstandingBalance()} className="shrink-0 rounded-lg bg-lime-400 px-4 py-2.5 text-xs font-semibold text-slate-950 disabled:opacity-50">Pay outstanding balance</button>
            : <span className="text-xs text-amber-900 dark:text-amber-100">Paystack requires at least R1.00; this balance will carry forward.</span>}
        </section>}

        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div><h2 className="text-sm font-semibold">Billing account</h2><p className="mt-1 text-xs text-slate-500">Choose an account to view its billing details.</p></div>
          {billingAccounts.length > 0 && <label className="block max-w-xl text-xs font-medium text-slate-600 dark:text-slate-300">Selected billing account
            <select value={selectedBillingAccountId} onChange={(event) => {
              const nextId = event.target.value;
              selectedBillingAccountRef.current = nextId;
              setSelectedBillingAccountId(nextId);
              const selected = billingAccounts.find((account) => account.id === nextId);
              void loadSummary(selected?.canManageAccount === false ? undefined : nextId);
            }} className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
              {billingAccounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.status.replaceAll('_', ' ')}</option>)}
            </select>
          </label>}
        </section>

        {summary.billingAccount ? (
          <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="text-sm font-semibold">{summary.billingAccount.name}</h2><p className="mt-1 text-xs text-slate-500">Billing account · monthly PAYG · ZAR</p></div>
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusTone(summary.billingAccount.status)}`}>{summary.billingAccount.status.replaceAll('_', ' ')}</span>
            </div>
            <div className="space-y-3">
              {summary.billingAccount.paymentMethods.map((method) => (
                <div key={method.id} className="flex flex-col gap-3 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                  <div className="flex min-w-0 items-center gap-3"><CreditCard className="h-5 w-5 shrink-0 text-slate-500" /><div className="min-w-0"><div className="truncate text-sm font-medium">{method.brand || 'Card'} •••• {method.last4}</div><div className="text-xs text-slate-500">Expires {String(method.expiryMonth).padStart(2, '0')}/{method.expiryYear}</div></div><span className={`rounded-full px-2 py-1 text-[10px] font-semibold uppercase ${method.role === 'primary' ? 'bg-lime-100 text-lime-900 dark:bg-lime-950/50 dark:text-lime-300' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>{method.role}</span></div>
                  {summary.billingAccount?.canManageAccount && <div className="flex flex-wrap gap-2">{method.role !== 'primary' && <button type="button" disabled={busy} onClick={() => void setPrimary(method.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold dark:border-slate-700 disabled:opacity-50"><Check className="h-3.5 w-3.5" /> Make primary</button>}<button type="button" disabled={busy} onClick={() => void removeMethod(method.id)} aria-label={`Remove card ending ${method.last4}`} className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-900 dark:text-red-300 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" /> Remove</button></div>}
                </div>
              ))}
              {summary.billingAccount.paymentMethods.length === 0 && <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">Add and verify a payment card before sending WhatsApp messages.</p>}
            </div>
            {summary.billingAccount.canManageAccount && summary.billingAccount.paymentMethods.length < 2 && <div className="space-y-2"><button type="button" disabled={busy || !summary.paymentCollectionEnabled || !billingContextWorkspaceId} onClick={() => void addCard()} className="inline-flex items-center gap-2 rounded-lg bg-lime-400 px-4 py-2.5 text-xs font-semibold text-slate-950 disabled:opacity-50"><Plus className="h-4 w-4" />{summary.billingAccount.paymentMethods.length ? 'Add backup card' : 'Add card and enable PAYG'}</button><p className="text-xs text-slate-500">{billingContextWorkspaceId ? 'Paystack charges R1 to verify the card, then requests a refund. Card details are handled by Paystack.' : 'Add a workspace to this account before configuring its payment card.'}</p></div>}
            {summary.billingAccount.canManageAccount && summary.billingAccount.status === 'past_due' && <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200"><p>Payment failed or an invoice remains overdue. Messaging stays paused until the balance is settled.</p><button type="button" disabled={busy || !summary.paymentCollectionEnabled || summary.billingAccount.paymentMethods.length === 0} onClick={() => void retryCollection()} className="rounded-lg border border-red-300 px-3 py-2 font-semibold dark:border-red-800 disabled:opacity-50">Retry saved card</button></div>}
            {!summary.paymentCollectionEnabled && <p className="text-xs text-amber-700 dark:text-amber-300">Payment setup is temporarily unavailable. Try again later.</p>}

            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold">Workspaces in this billing account</h3><p className="mt-1 text-xs text-slate-500">Each workspace keeps separate contacts, integrations, roles and messages.</p></div></div>
              <div className="mt-3 space-y-2">{summary.billingAccount.workspaces.map((workspace) => <div key={workspace.workspaceId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-950"><span className="font-medium">{workspace.name}</span>{summary.billingAccount?.canManageAccount && workspace.workspaceId !== activeWorkspace.id && <button type="button" disabled={busy} onClick={() => void removeWorkspace(workspace.workspaceId)} className="text-red-700 underline dark:text-red-300 disabled:opacity-50">Remove</button>}</div>)}</div>
              {summary.billingAccount.canManageAccount && availableWorkspaces.length > 0 && <form onSubmit={addWorkspace} className="mt-3 flex flex-col gap-2 sm:flex-row"><select required value={targetWorkspaceId} onChange={(event) => setTargetWorkspaceId(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"><option value="">Choose a workspace to add or move…</option>{availableWorkspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}{workspace.billingAccountId ? ' · move from another account' : ''}</option>)}</select><button type="submit" disabled={busy || !targetWorkspaceId} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold dark:border-slate-700 disabled:opacity-50">Add or move workspace</button></form>}
            </div>
          </section>
        ) : <div className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-300">No billing account is attached to this workspace. <a href="/account" className="font-semibold text-teal-700 underline dark:text-teal-300">Open Account</a> to create or manage billing accounts.</div>}

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold dark:border-slate-800">Monthly history</div>
          {summary.months.length === 0 ? <p className="p-6 text-center text-xs text-slate-500">No billable WhatsApp messages recorded yet.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-xs"><thead className="bg-slate-50 text-slate-500 dark:bg-slate-950"><tr><th className="px-4 py-3 font-medium">Month</th><th className="px-4 py-3 font-medium">Inbound</th><th className="px-4 py-3 font-medium">Outbound</th><th className="px-4 py-3 text-right font-medium">Amount</th><th className="px-4 py-3 text-right font-medium">Status</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{summary.months.map((month) => <tr key={month.month}><td className="px-4 py-3 font-medium">{month.month}</td><td className="px-4 py-3">{month.inboundMessages}</td><td className="px-4 py-3">{month.outboundMessages}</td><td className="px-4 py-3 text-right font-semibold tabular-nums">{money(month.amountCents)}</td><td className="px-4 py-3 text-right"><span className={`rounded-full px-2 py-1 text-[10px] font-semibold uppercase ${statusTone(month.status)}`}>{month.status.replaceAll('_', ' ')}</span></td></tr>)}</tbody></table></div>}
        </section>
      </>}
    </div>
  );
}
