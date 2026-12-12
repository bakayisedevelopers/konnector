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
  wabaId?: string | null;
  wabaName?: string | null;
  phoneNumberId?: string | null;
  verifiedPhoneNumber?: string | null;
  verifiedPhoneName?: string | null;
  testPhoneNumber?: string | null;
  authorizedRecipients?: string[];
  authorizedRecipientsForForm?: string[];
  assetValidationStatus?: string;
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
  recentMetaErrors?: Array<{ operation: string; httpStatus: number | null; metaCode: string | null; message: string; occurredAt: string }>;
}

const initial = { wabaId: '', phoneNumberId: '', testPhoneNumber: '', recipients: '' };

export function MetaTestDiagnostics() {
  const { apiFetch, refreshWorkspaces, setActiveWorkspaceId } = useApp();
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
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Meta diagnostic action failed.'); }
    finally { setBusy(false); }
  };

  const value = (label: string, item: React.ReactNode) => (
    <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 break-words text-xs font-medium text-slate-800 dark:text-slate-100">{item || '—'}</div>
    </div>
  );

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Activity className="h-4 w-4 text-lime-600" /> Internal WhatsApp test diagnostics</h2>
          <p className="mt-1 text-xs text-slate-500">Administrator-only test assets. Customer onboarding stays disabled; credentials are never shown here.</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={busy} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700">
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {error && <div className="rounded-lg bg-red-50 p-3 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">{error}</div>}
      {notice && <div className="rounded-lg bg-emerald-50 p-3 text-xs text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300">{notice}</div>}

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {value('Meta connection', data?.connectionStatus || (data?.configured ? 'configured' : 'not configured'))}
        {value('Credential', data?.credentialConfigured ? 'Configured · server-side Secret Manager' : 'Not configured')}
        {value('Meta App ID', data?.appIdConfigured ? 'Configured' : 'Missing')}
        {value('Customer onboarding', data?.onboardingEnabled ? 'Enabled' : 'Disabled')}
        {value('WABA', data?.wabaName ? `${data.wabaName} · ${data.wabaId || ''}` : data?.wabaId)}
        {value('Phone number ID', data?.phoneNumberId)}
        {value('Verified sender', data?.verifiedPhoneNumber || data?.testPhoneNumber)}
        {value('Meta asset validation', data?.assetValidationStatus)}
        {value('WABA app subscription', data?.wabaSubscriptionStatus)}
        {value('Permissions', data?.grantedPermissions?.join(', '))}
        {value('Last inbound event', data?.lastIncomingWebhookAt ? `${data.lastIncomingWebhookEvent || 'WhatsApp event'} · ${new Date(data.lastIncomingWebhookAt).toLocaleString()}` : null)}
        {value('Last outgoing message', data?.lastSuccessfulOutgoingMessageAt ? `${data.lastOutgoingMessageStatus || 'sent'} · ${new Date(data.lastSuccessfulOutgoingMessageAt).toLocaleString()}` : null)}
        {value('Template sync', data?.templateSyncAt ? `${data.templateSyncStatus} · ${data.templateCount || 0} · ${new Date(data.templateSyncAt).toLocaleString()}` : data?.templateSyncStatus)}
      </div>
      <p className="text-xs text-slate-500">This status checks whether the app is subscribed to the WABA. Meta Developer Dashboard webhook field subscriptions are configured separately: subscribe to <span className="font-mono">messages</span> for messages and delivery statuses, <span className="font-mono">message_template_status_update</span> for template updates, and <span className="font-mono">account_update</span> for hosted onboarding events.</p>
      {Boolean(data?.authorizedRecipients?.length) && <p className="text-xs text-slate-500">Authorized test recipients (masked): {data?.authorizedRecipients?.join(', ')}</p>}

      <details className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
        <summary className="cursor-pointer text-xs font-semibold">Configure internal Meta test asset</summary>
        <p className="mt-2 text-xs text-slate-500">Existing WABA and phone IDs, saved sender details, and the authorized recipient list are prefilled when available. Missing recipient numbers remain editable. No token or app secret field is accepted; the server verifies the WABA and phone association with its Secret Manager credential before saving.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {([
            ['wabaId', 'WhatsApp Business Account ID'],
            ['phoneNumberId', 'Phone number ID'],
            ['testPhoneNumber', 'Test sender number (E.164)'],
          ] as const).map(([key, label]) => (
            <label key={key} className="text-xs font-medium">{label}
              <input value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 font-mono text-xs dark:border-slate-700" />
            </label>
          ))}
          <label className="text-xs font-medium sm:col-span-2">Approved test recipients (one E.164 number per line)
            <textarea rows={3} value={form.recipients} onChange={(event) => setForm({ ...form, recipients: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 font-mono text-xs dark:border-slate-700" placeholder="+27820000000" />
          </label>
        </div>
        <button type="button" disabled={busy} onClick={() => void runAction('configure')} className="mt-3 rounded-lg bg-lime-400 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50">{busy ? 'Working…' : 'Save test asset configuration'}</button>
      </details>

      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !data?.configured || !data.credentialConfigured} onClick={() => void runAction('connection')} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:opacity-50 dark:border-slate-700"><Wifi className="h-3.5 w-3.5" /> Test Meta connection and webhook subscription</button>
        <button type="button" disabled={busy || !data?.configured || data.connectionStatus !== 'verified'} onClick={() => void runAction('templates')} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:opacity-50 dark:border-slate-700"><RefreshCw className="h-3.5 w-3.5" /> Sync Meta templates</button>
      </div>

      {data?.recentMetaErrors?.length ? (
        <div className="space-y-2">
          <h3 className="flex items-center gap-2 text-xs font-semibold"><ShieldCheck className="h-3.5 w-3.5" /> Recent sanitized Meta errors</h3>
          {data.recentMetaErrors.map((item, index) => <div key={`${item.operation}-${item.occurredAt}-${index}`} className="rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-950"><span className="font-medium">{item.operation}</span> · HTTP {item.httpStatus ?? '—'} · code {item.metaCode || '—'} · {item.message}</div>)}
        </div>
      ) : null}
      <a className="inline-block text-xs text-emerald-700 underline dark:text-lime-400" href="https://konnector.bakayise.com" target="_blank" rel="noreferrer">Open the Konnector workspace to test messages</a>
    </section>
  );
}
