import React, { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw, ShieldCheck, Wifi } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';

interface Diagnostics {
  configured: boolean;
  credentialConfigured: boolean;
  credentialSource?: string | null;
  appIdConfigured: boolean;
  onboardingEnabled: boolean;
  workspaceId?: string;
  workspaceName?: string | null;
  workspaceRole?: string | null;
  workspaceMembershipStatus?: string;
  wabaId?: string | null;
  wabaName?: string | null;
  phoneNumberId?: string | null;
  verifiedPhoneNumber?: string | null;
  verifiedPhoneName?: string | null;
  testPhoneNumber?: string | null;
  authorizedRecipients?: string[];
  authorizedRecipientsForForm?: string[];
  assetValidationStatus?: string;
  assetValidationError?: { httpStatus: number | null; metaCode: string | null; metaSubcode: string | null; errorType: string | null; category: string; stage: string | null; message: string } | null;
  graphApiVersion?: string;
  permissionValidationStatus?: string;
  liveGrantedPermissions?: string[];
  connectionStatus?: string;
  grantedPermissions?: string[];
  wabaSubscriptionStatus?: string;
  lastConnectionCheckAt?: string | null;
  lastIncomingWebhookAt?: string | null;
  lastIncomingWebhookEvent?: string | null;
  lastSuccessfulOutgoingMessageAt?: string | null;
  lastOutgoingMessageStatus?: string | null;
  templateSyncStatus?: string;
  templateSyncAt?: string | null;
  templateCount?: number;
  workspaceMetaTemplateCount?: number | null;
  recentMetaErrors?: Array<{ operation: string; category?: string; stage?: string | null; httpStatus: number | null; metaCode: string | null; metaSubcode?: string | null; errorType?: string | null; message: string; occurredAt: string }>;
}

const initial = { wabaId: '', phoneNumberId: '', testPhoneNumber: '', recipients: '' };

export function MetaTestDiagnostics() {
  const { user, apiFetch, refreshWorkspaces, refreshBundle, setActiveWorkspaceId } = useApp();
  const [data, setData] = useState<Diagnostics | null>(null);
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const diagnostics = await apiFetch<Diagnostics>('/api/admin/meta-test/diagnostics');
      setData(diagnostics);
      setForm((current) => ({
        wabaId: diagnostics.wabaId || current.wabaId,
        phoneNumberId: diagnostics.phoneNumberId || current.phoneNumberId,
        testPhoneNumber: diagnostics.testPhoneNumber || current.testPhoneNumber,
        recipients: diagnostics.authorizedRecipientsForForm?.length
          ? diagnostics.authorizedRecipientsForForm.join('\n')
          : current.recipients,
      }));
    }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to load Meta diagnostics.'); }
  }, [apiFetch]);

  useEffect(() => { void load(); }, [load]);

  const runAction = async (action: 'configure' | 'connection' | 'templates') => {
    setBusy(true); setError(null); setNotice(null);
    try {
      if (action === 'configure') {
        const result = await apiFetch<{ workspaceId: string; credentialConfigured: boolean }>('/api/admin/meta-test/config', {
          method: 'POST',
          body: JSON.stringify({
            wabaId: form.wabaId.trim(),
            phoneNumberId: form.phoneNumberId.trim(),
            testPhoneNumber: form.testPhoneNumber.trim(),
            allowedRecipients: form.recipients.split(/[\n,]+/).map((item) => item.trim()).filter(Boolean),
          }),
        });
        window.localStorage.setItem('konnector_active_ws', result.workspaceId);
        await refreshWorkspaces();
        setActiveWorkspaceId(result.workspaceId);
        setNotice('Internal test account details saved. The access token remains server-side in Secret Manager.');
      } else if (action === 'connection') {
        const result = await apiFetch<{ connected: boolean; wabaSubscriptionStatus: string }>('/api/admin/meta-test/connection', { method: 'POST' });
        setNotice(result.connected ? `Meta connection checked; webhook subscription status: ${result.wabaSubscriptionStatus}.` : 'Meta connection was not verified.');
      } else {
        const result = await apiFetch<{ count: number; source: string }>('/api/admin/meta-test/templates/sync', { method: 'POST' });
        setNotice(`Synchronized ${result.count} templates from ${result.source}.`);
      }
      await Promise.all([load(), refreshWorkspaces(), refreshBundle()]);
    } catch (err) { setError(err instanceof Error ? err.message : 'Meta diagnostic action failed.'); }
    finally { setBusy(false); }
  };

  const value = (label: string, item: React.ReactNode) => (
    <div className="min-h-[78px] rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-white/10 dark:bg-[#0d1511]">
      <div className="text-[10px] font-bold uppercase tracking-[0.13em] text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-2 break-words text-xs font-semibold leading-5 text-slate-800 dark:text-slate-100">{item || <span className="font-normal text-slate-400">Not reported</span>}</div>
    </div>
  );

  return (
    <section className="space-y-5 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-900/[0.035] dark:border-white/10 dark:bg-[#111a15] sm:p-7">
      <div className="flex flex-col gap-4 border-b border-slate-100 pb-5 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-lime-100 text-emerald-900 dark:bg-lime-300/10 dark:text-lime-300"><Activity className="h-5 w-5" /></span>
          <div>
            <div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-semibold tracking-tight text-slate-950 dark:text-white">Internal WhatsApp diagnostics</h2><span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.13em] text-amber-800 dark:border-amber-300/15 dark:bg-amber-300/10 dark:text-amber-200">Test assets only</span></div>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-500 dark:text-slate-400">Inspect the server-side connection and test setup. Customer onboarding remains disabled, and credentials stay on the server.</p>
          </div>
        </div>
        <button type="button" onClick={() => void load()} disabled={busy} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5">
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> Refresh diagnostics
        </button>
      </div>

      {error && <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs leading-5 text-rose-800 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
      {notice && <div role="status" className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs leading-5 text-emerald-900 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-200"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />{notice}</div>}

      <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        {value('Meta connection', data?.connectionStatus || (data?.configured ? 'configured' : 'not configured'))}
        {value('Credential', data?.credentialConfigured ? 'Configured · server-side Secret Manager' : 'Not configured')}
        {value('Meta App ID', data?.appIdConfigured ? 'Configured' : 'Missing')}
        {value('Customer onboarding', data?.onboardingEnabled ? 'Enabled' : 'Disabled')}
        {value('Internal test workspace', data?.workspaceName ? `${data.workspaceName} · ${data.workspaceRole || data.workspaceMembershipStatus || 'access pending'}` : data?.workspaceMembershipStatus)}
        {value('Workspace ID', data?.workspaceId)}
        {value('Admin Firebase UID', user?.uid)}
        {value('WABA', data?.wabaName ? `${data.wabaName} · ${data.wabaId || ''}` : data?.wabaId)}
        {value('Phone number ID', data?.phoneNumberId)}
        {value('Verified sender', data?.verifiedPhoneNumber || data?.testPhoneNumber)}
        {value('Meta asset validation', data?.assetValidationStatus)}
        {value('Graph API version', data?.graphApiVersion)}
        {value('Permission check', data?.permissionValidationStatus)}
        {value('Live token permissions', data?.liveGrantedPermissions?.join(', '))}
        {value('WABA app subscription', data?.wabaSubscriptionStatus)}
        {value('Permissions', data?.grantedPermissions?.join(', '))}
        {value('Last inbound event', data?.lastIncomingWebhookAt ? `${data.lastIncomingWebhookEvent || 'WhatsApp event'} · ${new Date(data.lastIncomingWebhookAt).toLocaleString()}` : null)}
        {value('Last outgoing message', data?.lastSuccessfulOutgoingMessageAt ? `${data.lastOutgoingMessageStatus || 'sent'} · ${new Date(data.lastSuccessfulOutgoingMessageAt).toLocaleString()}` : null)}
        {value('Template sync', data?.templateSyncAt ? `${data.templateSyncStatus} · ${data.templateCount || 0} · ${new Date(data.templateSyncAt).toLocaleString()}` : data?.templateSyncStatus)}
        {value('Meta templates in this workspace', data?.workspaceMetaTemplateCount)}
      </div>
      {data?.assetValidationError && (
        <div role="status" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs leading-5 text-rose-900 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-100">
          <div className="font-semibold">Meta validation: {data.assetValidationError.category.replaceAll('_', ' ')}</div>
          <div className="mt-1 text-rose-800/90 dark:text-rose-100/80">
            {[
              data.assetValidationError.stage ? `Step: ${data.assetValidationError.stage.replaceAll('_', ' ')}` : '',
              data.assetValidationError.httpStatus ? `HTTP ${data.assetValidationError.httpStatus}` : '',
              data.assetValidationError.metaCode ? `Meta code ${data.assetValidationError.metaCode}` : '',
              data.assetValidationError.metaSubcode ? `subcode ${data.assetValidationError.metaSubcode}` : '',
              data.assetValidationError.errorType || '',
            ].filter(Boolean).join(' · ')}
          </div>
          <p className="mt-1">{data.assetValidationError.message}</p>
        </div>
      )}
      <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 px-4 py-3 text-xs leading-5 text-sky-900 dark:border-sky-300/10 dark:bg-sky-300/[0.06] dark:text-sky-200"><p className="font-semibold">Webhook field subscriptions are separate</p><p className="mt-1 text-sky-800/90 dark:text-sky-200/80">This panel checks the app’s WABA subscription. In Meta Developer Dashboard, subscribe to <span className="rounded bg-white/70 px-1 font-mono dark:bg-black/20">messages</span> for messages and statuses, <span className="rounded bg-white/70 px-1 font-mono dark:bg-black/20">message_template_status_update</span> for template updates, and <span className="rounded bg-white/70 px-1 font-mono dark:bg-black/20">account_update</span> for hosted onboarding events.</p></div>
      {Boolean(data?.authorizedRecipients?.length) && <p className="rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-600 dark:bg-white/[0.03] dark:text-slate-400">Authorized test recipients (masked): <span className="font-mono font-semibold">{data?.authorizedRecipients?.join(', ')}</span></p>}

      <details className="group rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-white/10 dark:bg-white/[0.025] sm:p-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-xs font-semibold text-slate-900 dark:text-slate-100"><span className="flex items-center gap-2.5"><span className="grid h-8 w-8 place-items-center rounded-lg bg-white text-slate-700 shadow-sm dark:bg-white/5 dark:text-slate-200"><Wifi className="h-4 w-4" /></span>Configure internal Meta test asset</span><span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-bold text-slate-600 group-open:hidden dark:border-white/10 dark:bg-[#111a15] dark:text-slate-300">Show setup</span><span className="hidden rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-bold text-slate-600 group-open:inline-flex dark:border-white/10 dark:bg-[#111a15] dark:text-slate-300">Hide setup</span></summary>
        <p className="mt-3 max-w-3xl text-xs leading-5 text-slate-500 dark:text-slate-400">Existing WABA and phone IDs, sender details, and recipients are prefilled when available. The server validates asset ownership using its Secret Manager credential. This form does not accept an access token or app secret.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {([
            ['wabaId', 'WhatsApp Business Account ID'],
            ['phoneNumberId', 'Phone number ID'],
            ['testPhoneNumber', 'Test sender number (E.164)'],
          ] as const).map(([key, label]) => (
            <label key={key} className="text-xs font-medium">{label}
              <input value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-xs outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 dark:border-white/10 dark:bg-[#0b110e]" />
            </label>
          ))}
          <label className="text-xs font-medium sm:col-span-2">Approved test recipients (one E.164 number per line)
            <textarea rows={3} value={form.recipients} onChange={(event) => setForm({ ...form, recipients: event.target.value })} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-xs outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 dark:border-white/10 dark:bg-[#0b110e]" placeholder="+27820000000" />
          </label>
        </div>
        <button type="button" disabled={busy} onClick={() => void runAction('configure')} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-slate-700 disabled:cursor-wait disabled:opacity-50 dark:bg-lime-300 dark:text-slate-950 dark:hover:bg-lime-200">{busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}{busy ? 'Saving configuration…' : 'Save test asset configuration'}</button>
      </details>

      <div className="flex flex-col gap-2 border-t border-slate-100 pt-4 dark:border-white/10 sm:flex-row">
        <button type="button" disabled={busy || !data?.configured || !data.credentialConfigured} onClick={() => void runAction('connection')} className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-lime-300 dark:text-slate-950 dark:hover:bg-lime-200"><Wifi className="h-3.5 w-3.5" /> Test Meta connection</button>
        <button type="button" disabled={busy || !data?.configured || data.connectionStatus !== 'verified'} onClick={() => void runAction('templates')} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5"><RefreshCw className="h-3.5 w-3.5" /> Sync Meta templates</button>
      </div>

      {data?.recentMetaErrors?.length ? (
        <div className="space-y-2">
          <h3 className="flex items-center gap-2 text-xs font-semibold"><ShieldCheck className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300" /> Recent sanitized Meta errors</h3>
          {data.recentMetaErrors.map((item, index) => <div key={`${item.operation}-${item.occurredAt}-${index}`} className="rounded-xl border border-amber-200/70 bg-amber-50/70 p-3.5 text-xs leading-5 text-amber-950 dark:border-amber-300/10 dark:bg-amber-300/[0.05] dark:text-amber-100"><span className="font-semibold">{item.operation}</span>{item.category && <><span className="mx-1.5 text-amber-700/50">·</span>{item.category.replaceAll('_', ' ')}</>}<span className="mx-1.5 text-amber-700/50">·</span>HTTP {item.httpStatus ?? '—'}<span className="mx-1.5 text-amber-700/50">·</span>code {item.metaCode || '—'}{item.metaSubcode && <><span className="mx-1.5 text-amber-700/50">·</span>subcode {item.metaSubcode}</>}<p className="mt-1 text-amber-900/80 dark:text-amber-100/75">{item.message}</p></div>)}
        </div>
      ) : null}
      <a className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-800 transition hover:text-emerald-950 dark:text-lime-300 dark:hover:text-lime-200" href={data?.workspaceId ? `https://konnector.bakayise.com/?workspaceId=${encodeURIComponent(data.workspaceId)}` : 'https://konnector.bakayise.com'} target="_blank" rel="noreferrer">Open the internal test workspace <span aria-hidden="true">↗</span></a>
    </section>
  );
}
