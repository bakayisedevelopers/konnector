import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, LoaderCircle, MessageSquareText, Phone, RefreshCw, ShieldCheck, Smartphone, Workflow } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';
import { createMetaEmbeddedSignupLoginOptions } from '../../lib/metaEmbeddedSignupLaunch.ts';

type MetaSdkResponse = { authResponse?: { code?: string }; error?: { message?: string } };
type MetaSdk = {
  init: (options: { appId: string; xfbml: boolean; version: string }) => void;
  login: (callback: (response: MetaSdkResponse) => void, options: Record<string, unknown>) => void;
};
declare global { interface Window { FB?: MetaSdk; fbAsyncInit?: () => void } }

type ConnectionMethod = 'standard_cloud_api' | 'whatsapp_business_app_coexistence';
interface SignupSessionResponse { state: string; appId: string; configId: string; graphApiVersion: string; connectionMethod?: ConnectionMethod; status?: string; stage?: string; action?: string; phones?: PhoneChoice[]; selectedPhoneNumberId?: string }
interface PhoneChoice { id: string; displayPhoneNumber: string; verifiedName: string; qualityRating: string }
interface SignupAccount { waba_id: string; phone_number_id?: string; business_id?: string }

let sdkPromise: Promise<MetaSdk> | null = null;
function loadMetaSdk(appId: string, version: string): Promise<MetaSdk> {
  if (window.FB) {
    window.FB.init({ appId, xfbml: false, version });
    return Promise.resolve(window.FB);
  }
  if (!sdkPromise) {
    sdkPromise = new Promise<MetaSdk>((resolve, reject) => {
      const existing = document.getElementById('facebook-jssdk') as HTMLScriptElement | null;
      const script = existing || document.createElement('script');
      const timer = window.setTimeout(() => reject(new Error('Meta signup could not load. Check your connection and retry.')), 15_000);
      const initialize = () => {
        if (!window.FB) { window.clearTimeout(timer); reject(new Error('Meta signup SDK did not initialize.')); return; }
        window.clearTimeout(timer);
        window.FB.init({ appId, xfbml: false, version });
        resolve(window.FB);
      };
      window.fbAsyncInit = initialize;
      if (!existing) {
        script.id = 'facebook-jssdk';
        script.src = 'https://connect.facebook.net/en_US/sdk.js';
        script.async = true;
        script.defer = true;
        script.onerror = () => { window.clearTimeout(timer); reject(new Error('Meta signup SDK could not be loaded.')); };
        document.head.appendChild(script);
      } else if (window.FB) initialize();
      else script.addEventListener('load', initialize, { once: true });
    }).catch((error) => { sdkPromise = null; throw error; });
  }
  return sdkPromise.then((sdk) => { sdk.init({ appId, xfbml: false, version }); return sdk; });
}

function readMetaMessage(event: MessageEvent, method: ConnectionMethod): { kind: 'finished'; account: SignupAccount; eventName: string } | { kind: 'cancelled' } | { kind: 'error' } | { kind: 'unsupported' } | null {
  if (event.origin !== 'https://www.facebook.com') return null;
  let payload: unknown = event.data;
  if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch { return null; } }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const message = payload as Record<string, unknown>;
  if (message.type !== 'WA_EMBEDDED_SIGNUP' || typeof message.event !== 'string') return null;
  if (message.event === 'CANCEL') return { kind: 'cancelled' };
  if (message.event === 'ERROR') return { kind: 'error' };
  const expectedEvent = method === 'whatsapp_business_app_coexistence' ? 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' : 'FINISH';
  if (message.event !== expectedEvent || !message.data || typeof message.data !== 'object' || Array.isArray(message.data)) return { kind: 'unsupported' };
  const data = message.data as Record<string, unknown>;
  const wabaId = typeof data.waba_id === 'string' && /^\d{1,64}$/.test(data.waba_id) ? data.waba_id : '';
  const phoneNumberId = typeof data.phone_number_id === 'string' && /^\d{1,64}$/.test(data.phone_number_id) ? data.phone_number_id : undefined;
  const businessId = typeof data.business_id === 'string' && /^\d{1,64}$/.test(data.business_id) ? data.business_id : undefined;
  return wabaId ? { kind: 'finished', eventName: message.event, account: { waba_id: wabaId, ...(phoneNumberId ? { phone_number_id: phoneNumberId } : {}), ...(businessId ? { business_id: businessId } : {}) } } : { kind: 'error' };
}

export function EmbeddedSignupPanel() {
  const { activeWorkspace, activeRole, apiFetch, refreshBundle, bundle } = useApp();
  const activeWorkspaceIdRef = useRef<string | null>(activeWorkspace?.id || null);
  activeWorkspaceIdRef.current = activeWorkspace?.id || null;
  const [available, setAvailable] = useState(false);
  const [connectionMethod, setConnectionMethod] = useState<ConnectionMethod>('standard_cloud_api');
  const [availabilityMessage, setAvailabilityMessage] = useState('Checking internal test access…');
  const [session, setSession] = useState<SignupSessionResponse | null>(null);
  const [preparedSession, setPreparedSession] = useState<SignupSessionResponse | null>(null);
  const [phones, setPhones] = useState<PhoneChoice[]>([]);
  const [selectedPhoneId, setSelectedPhoneId] = useState('');
  const [pin, setPin] = useState('');
  const [action, setAction] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<{ contacts?: string; history?: string }>({});
  const [syncBusy, setSyncBusy] = useState(false);
  const sdkRef = useRef<MetaSdk | null>(null);
  const preparedSessionRef = useRef<SignupSessionResponse | null>(null);
  const signupCleanupRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(false);
  const currentIntegration = bundle.integrations.find((item) => item.provider === 'whatsapp' && item.status === 'connected');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      signupCleanupRef.current?.();
      signupCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!activeWorkspace || !['Owner', 'Administrator', 'Developer'].includes(String(activeRole))) {
      setAvailable(false); setAvailabilityMessage('Workspace integration-management access is required.'); return;
    }
    let cancelled = false;
    setAvailable(false); setPreparedSession(null); preparedSessionRef.current = null;
    setSession(null); setPhones([]); setSelectedPhoneId(''); setAction(null); setPin(''); setNotice(null); setError(null);
    setAvailabilityMessage('Checking internal test access…');
    apiFetch<{ available: boolean; reason?: string; appId?: string; configId?: string; graphApiVersion?: string }>(`/api/meta/embedded-signup/availability?workspaceId=${encodeURIComponent(activeWorkspace.id)}`)
      .then(async (result) => {
        if (cancelled) return;
        setAvailable(result.available);
        setAvailabilityMessage(result.available ? 'Internal Meta test access is ready for this workspace.' : result.reason || 'Internal signup is not enabled for this workspace.');
        if (!result.available || !result.appId || !result.configId || !result.graphApiVersion) return;
        const current = await apiFetch<{ data: SignupSessionResponse | null }>(`/api/meta/embedded-signup/sessions/current?workspaceId=${encodeURIComponent(activeWorkspace.id)}`);
        if (cancelled) return;
        if (current.data && (current.data.connectionMethod === connectionMethod || current.data.status !== 'awaiting_authorization')) {
          const resumed = current.data;
          if (resumed.connectionMethod && resumed.connectionMethod !== connectionMethod) setConnectionMethod(resumed.connectionMethod);
          setSession(resumed);
          setPhones(resumed.phones || []);
          setSelectedPhoneId(resumed.selectedPhoneNumberId || resumed.phones?.[0]?.id || '');
          setAction(resumed.action || null);
          setNotice(resumed.action === 'registration_pending' ? 'Meta is still confirming number registration.' : resumed.status === 'processing' ? 'Konnector is finishing this setup. Check its status shortly.' : 'An unfinished Meta signup was restored for this workspace.');
          if (resumed.status === 'awaiting_authorization') {
            const sdk = await loadMetaSdk(result.appId, result.graphApiVersion);
            if (cancelled) return;
            sdkRef.current = sdk;
            preparedSessionRef.current = resumed;
            setPreparedSession(resumed);
          }
          return;
        }
        const sessionData = (await apiFetch<{ data: SignupSessionResponse }>('/api/meta/embedded-signup/sessions', { method: 'POST', body: JSON.stringify({ workspaceId: activeWorkspace.id, connectionMethod }) })).data;
        const sdk = await loadMetaSdk(result.appId, result.graphApiVersion);
        if (cancelled) return;
        sdkRef.current = sdk;
        preparedSessionRef.current = sessionData;
        setPreparedSession(sessionData);
      })
      .catch((err) => { if (!cancelled) setAvailabilityMessage(err instanceof Error ? err.message : 'Meta signup could not be prepared.'); });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspace?.id, activeRole, connectionMethod, apiFetch]);

  const startSignup = useCallback(() => {
    const signupSession = preparedSessionRef.current;
    const sdk = sdkRef.current;
    if (!activeWorkspace || !available || busy || !signupSession || !sdk) return;
    const workspaceIdAtStart = activeWorkspace.id;
    setBusy(true); setError(null); setNotice(null); setPhones([]); setAction(null); setSession(signupSession);
    preparedSessionRef.current = null; setPreparedSession(null);
    // FB.login is called directly from the click handler so mobile browsers permit the popup.
    const resultPromise = new Promise<{ code: string; account: SignupAccount; eventName: string }>((resolve, reject) => {
      let code = '';
      let signupResult: { account: SignupAccount; eventName: string } | null = null;
      let finished = false;
      const cleanup = () => { window.removeEventListener('message', onMessage); window.clearTimeout(timer); if (signupCleanupRef.current === cleanup) signupCleanupRef.current = null; };
      const fail = (message: string) => { if (finished) return; finished = true; cleanup(); reject(new Error(message)); };
      const complete = () => { if (finished || !code || !signupResult) return; finished = true; cleanup(); resolve({ code, ...signupResult }); };
      const onMessage = (event: MessageEvent) => {
        const parsed = readMetaMessage(event, signupSession.connectionMethod || 'standard_cloud_api');
        if (!parsed) return;
        if (parsed.kind === 'cancelled') return fail('Meta signup was cancelled.');
        if (parsed.kind === 'unsupported') return fail('Meta returned a completion event for a different signup option. No Konnector connection was created.');
        if (parsed.kind === 'error') return fail('Meta did not authorize WhatsApp signup. Check the app verification and access status in Meta. No Konnector connection was created.');
        signupResult = { account: parsed.account, eventName: parsed.eventName }; complete();
      };
      const timer = window.setTimeout(() => fail('Meta signup timed out. Start again when you are ready.'), 120_000);
      window.addEventListener('message', onMessage);
      signupCleanupRef.current = cleanup;
      sdk.login((response) => {
        if (response.authResponse?.code) { code = response.authResponse.code; complete(); }
        else fail('Meta authorization was cancelled or could not be completed. No Konnector connection was created.');
      }, createMetaEmbeddedSignupLoginOptions(signupSession.configId, signupSession.connectionMethod || 'standard_cloud_api'));
    });
    void resultPromise.then(async (result) => {
      let completed: { data: { status: string; phones?: PhoneChoice[]; action?: string; phoneNumberId?: string; message: string } };
      try {
        if (mountedRef.current) setNotice('Meta authorized the signup. Konnector is validating the account, number, webhook and templates…');
        completed = await apiFetch('/api/meta/embedded-signup/complete', {
          method: 'POST', body: JSON.stringify({ state: signupSession.state, code: result.code, eventOrigin: 'https://www.facebook.com', eventMessage: { type: 'WA_EMBEDDED_SIGNUP', event: result.eventName, data: result.account } }),
        });
      } catch (err) {
        if (!mountedRef.current || activeWorkspaceIdRef.current !== workspaceIdAtStart) return;
        setError(err instanceof Error ? err.message : 'Meta setup could not be completed.');
        try {
          const current = await apiFetch<{ data: SignupSessionResponse | null }>(`/api/meta/embedded-signup/sessions/current?workspaceId=${encodeURIComponent(activeWorkspace.id)}`);
          if (current.data) {
            if (current.data.status === 'awaiting_authorization') {
              setSession(null); preparedSessionRef.current = current.data; setPreparedSession(current.data);
            } else {
              setSession(current.data); setPhones(current.data.phones || []);
              setSelectedPhoneId(current.data.selectedPhoneNumberId || current.data.phones?.[0]?.id || '');
              setAction(current.data.action || null);
            }
          } else setSession(null);
        } catch { setSession(null); }
        return;
      }
      if (!mountedRef.current || activeWorkspaceIdRef.current !== workspaceIdAtStart) {
        if (completed.data.status === 'connected') await refreshBundle();
        return;
      }
      if (completed.data.status === 'awaiting_phone_selection') {
        setPhones(completed.data.phones || []); setSelectedPhoneId(completed.data.phones?.[0]?.id || ''); setNotice('Choose the verified phone number to connect.');
        setSession({ ...signupSession, status: completed.data.status, phones: completed.data.phones || [] });
      } else if (completed.data.status === 'action_required' || completed.data.status === 'registering_number') {
        setAction(completed.data.action || null); setNotice(completed.data.message);
        setSelectedPhoneId(completed.data.phoneNumberId || '');
        setSession({ ...signupSession, status: completed.data.status, action: completed.data.action });
      } else {
        setNotice(completed.data.message); setSession(null); await refreshBundle();
      }
    }).catch((err) => {
      if (!mountedRef.current || activeWorkspaceIdRef.current !== workspaceIdAtStart) return;
      setError(err instanceof Error ? err.message : 'WhatsApp could not be connected.');
      void apiFetch('/api/meta/embedded-signup/cancel', { method: 'POST', body: JSON.stringify({ state: signupSession.state }) }).catch(() => {});
      setSession(null);
    }).finally(() => { if (mountedRef.current) setBusy(false); });
  }, [activeWorkspace, available, busy, preparedSession, apiFetch, refreshBundle]);

  const finishSelection = async () => {
    if (!session || !selectedPhoneId || busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      setNotice('Konnector is validating the selected number and configuring the connection…');
      const result = await apiFetch<{ data: { status: string; action?: string; message: string; phoneNumberId?: string } }>('/api/meta/embedded-signup/select-phone', { method: 'POST', body: JSON.stringify({ state: session.state, phoneNumberId: selectedPhoneId }) });
      setAction(result.data.action || null); setNotice(result.data.message);
      setSession({ ...session, status: result.data.status, action: result.data.action });
      if (result.data.status === 'connected') { setSession(null); setPhones([]); setAction(null); await refreshBundle(); }
    } catch (err) { setError(err instanceof Error ? err.message : 'Connection setup could not continue.'); }
    finally { setBusy(false); }
  };

  const registerNumber = async () => {
    if (!session || !/^\d{6}$/.test(pin) || busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await apiFetch<{ data: { status: string; action?: string; message: string; phoneNumberId?: string } }>('/api/meta/embedded-signup/register-number', { method: 'POST', body: JSON.stringify({ state: session.state, pin }) });
      setPin(''); setAction(result.data.action || null); setNotice(result.data.message);
      setSession({ ...session, status: result.data.status, action: result.data.action });
      if (result.data.status === 'connected') { setSession(null); await refreshBundle(); }
    } catch (err) { setPin(''); setError(err instanceof Error ? err.message : 'Meta could not register this number.'); }
    finally { setBusy(false); }
  };

  const retryPreparation = async () => {
    if (!activeWorkspace || busy) return;
    setBusy(true); setError(null);
    try {
      const response = await apiFetch<{ data: SignupSessionResponse }>('/api/meta/embedded-signup/sessions', { method: 'POST', body: JSON.stringify({ workspaceId: activeWorkspace.id, connectionMethod }) });
      const sdk = await loadMetaSdk(response.data.appId, response.data.graphApiVersion);
      sdkRef.current = sdk; preparedSessionRef.current = response.data; setPreparedSession(response.data); setAvailabilityMessage('Meta signup is ready.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Meta signup could not be prepared.'); }
    finally { setBusy(false); }
  };

  const checkSignupStatus = async () => {
    if (!activeWorkspace || busy) return;
    setBusy(true); setError(null);
    try {
      const current = await apiFetch<{ data: SignupSessionResponse | null }>(`/api/meta/embedded-signup/sessions/current?workspaceId=${encodeURIComponent(activeWorkspace.id)}`);
      if (!current.data) { setSession(null); setPhones([]); setAction(null); setNotice('No active signup remains. Refreshing workspace connections.'); await refreshBundle(); return; }
      const resumed = current.data;
      setSession(resumed); setPhones(resumed.phones || []); setSelectedPhoneId(resumed.selectedPhoneNumberId || resumed.phones?.[0]?.id || ''); setAction(resumed.action || null);
      if (resumed.status === 'connected') { setSession(null); await refreshBundle(); }
      else setNotice(resumed.action === 'registration_pending' ? 'Meta is still confirming number registration.' : `Signup status: ${(resumed.status || 'in progress').replaceAll('_', ' ')}.`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Signup status could not be checked.'); }
    finally { setBusy(false); }
  };

  const requestCoexistenceSync = async (syncType: 'contacts' | 'history') => {
    if (!activeWorkspace || !currentIntegration || syncBusy) return;
    const description = syncType === 'contacts' ? 'WhatsApp Business app contacts' : 'WhatsApp Business app chat history (up to 180 days)';
    if (!window.confirm(`Request ${description} synchronization from Meta? This is optional, processes only data the business permits, and Meta allows this request once per completed onboarding.`)) return;
    setSyncBusy(true); setError(null); setNotice(null);
    try {
      const result = await apiFetch<{ data: { status: string; message: string } }>('/api/meta/coexistence/sync', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: activeWorkspace.id, integrationId: currentIntegration.id, syncType, consentConfirmed: true }),
      });
      setSyncState((current) => ({ ...current, [syncType]: result.data.status }));
      setNotice(result.data.message);
      await refreshBundle();
    } catch (err) { setError(err instanceof Error ? err.message : 'Meta synchronization could not be requested.'); }
    finally { setSyncBusy(false); }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start gap-3"><span className="rounded-lg bg-lime-100 p-2 text-lime-800 dark:bg-lime-950/50 dark:text-lime-300"><Workflow className="h-4 w-4" /></span><div><h2 className="text-sm font-semibold">Connect WhatsApp with Meta</h2><p className="mt-1 text-xs leading-5 text-slate-500">Meta’s secure popup configures this internal test workspace. Konnector stores the customer authorization encrypted on the server.</p></div></div>
      <div className="mt-4 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300"><ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-lime-300" />{availabilityMessage}</div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2" role="group" aria-label="WhatsApp connection method">
        <button type="button" disabled={Boolean(session && session.status !== 'awaiting_authorization')} aria-pressed={connectionMethod === 'standard_cloud_api'} onClick={() => setConnectionMethod('standard_cloud_api')} className={`rounded-xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${connectionMethod === 'standard_cloud_api' ? 'border-emerald-500 bg-emerald-50/70 dark:border-lime-400 dark:bg-lime-950/20' : 'border-slate-200 hover:border-slate-300 dark:border-slate-700'}`}>
          <span className="flex items-center gap-2 text-xs font-semibold"><Workflow className="h-4 w-4 text-emerald-700 dark:text-lime-300" />Standard Cloud API</span>
          <span className="mt-2 block text-[11px] leading-5 text-slate-500">Create or select eligible WhatsApp business assets for Konnector and the Cloud API.</span>
        </button>
        <button type="button" disabled={Boolean(session && session.status !== 'awaiting_authorization')} aria-pressed={connectionMethod === 'whatsapp_business_app_coexistence'} onClick={() => setConnectionMethod('whatsapp_business_app_coexistence')} className={`rounded-xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${connectionMethod === 'whatsapp_business_app_coexistence' ? 'border-emerald-500 bg-emerald-50/70 dark:border-lime-400 dark:bg-lime-950/20' : 'border-slate-200 hover:border-slate-300 dark:border-slate-700'}`}>
          <span className="flex items-center gap-2 text-xs font-semibold"><Smartphone className="h-4 w-4 text-emerald-700 dark:text-lime-300" />WhatsApp Business App · Coexistence</span>
          <span className="mt-2 block text-[11px] leading-5 text-slate-500">Keep the existing mobile app number active and use it in the mobile app and Konnector.</span>
        </button>
      </div>
      {currentIntegration && <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">This workspace already has an active WhatsApp connection. You can connect another number to the same workspace when Meta authorizes it.</p>}
      {currentIntegration?.connectionMethod === 'whatsapp_business_app_coexistence' && <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50 p-3 dark:border-sky-900 dark:bg-sky-950/30"><p className="text-xs font-semibold text-sky-900 dark:text-sky-200">WhatsApp Business App is connected alongside Konnector.</p><p className="mt-1 text-[11px] leading-5 text-sky-800 dark:text-sky-300">You can request one-time contact or history synchronization after obtaining the business’s consent. Keep the WhatsApp Business app open while Meta syncs. Mobile-app echoes and imported history are excluded from Konnector usage charges.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={syncBusy || Boolean(syncState.contacts && syncState.contacts !== 'not_requested') || Boolean(currentIntegration.coexistenceContactsSyncStatus && currentIntegration.coexistenceContactsSyncStatus !== 'not_requested')} onClick={() => void requestCoexistenceSync('contacts')} className="inline-flex items-center gap-2 rounded-lg border border-sky-300 px-3 py-2 text-[11px] font-semibold text-sky-900 disabled:opacity-50 dark:border-sky-800 dark:text-sky-200"><MessageSquareText className="h-3.5 w-3.5" />{syncState.contacts || currentIntegration.coexistenceContactsSyncStatus ? `Contacts: ${syncState.contacts || currentIntegration.coexistenceContactsSyncStatus}` : 'Sync contacts'}</button><button type="button" disabled={syncBusy || Boolean(syncState.history && syncState.history !== 'not_requested') || Boolean(currentIntegration.coexistenceHistorySyncStatus && currentIntegration.coexistenceHistorySyncStatus !== 'not_requested')} onClick={() => void requestCoexistenceSync('history')} className="inline-flex items-center gap-2 rounded-lg border border-sky-300 px-3 py-2 text-[11px] font-semibold text-sky-900 disabled:opacity-50 dark:border-sky-800 dark:text-sky-200"><RefreshCw className="h-3.5 w-3.5" />{syncState.history || currentIntegration.coexistenceHistorySyncStatus ? `History: ${syncState.history || currentIntegration.coexistenceHistorySyncStatus}` : 'Sync chat history'}</button></div></div>}
      {phones.length > 0 && session && <div className="mt-4 space-y-3"><label className="block text-xs font-medium">Verified phone number<select value={selectedPhoneId} onChange={(event) => setSelectedPhoneId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">{phones.map((phone) => <option key={phone.id} value={phone.id}>{phone.displayPhoneNumber || phone.id}{phone.verifiedName ? ` · ${phone.verifiedName}` : ''}</option>)}</select></label>{action === 'registration_pending' ? <button type="button" disabled={busy || !selectedPhoneId} onClick={() => void finishSelection()} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold dark:border-slate-700 disabled:opacity-50">{busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Check registration status</button> : <button type="button" disabled={busy || !selectedPhoneId} onClick={() => void finishSelection()} className="inline-flex items-center gap-2 rounded-lg bg-lime-400 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50">{busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />} {action === 'number_verification_required' ? 'Retry number check' : 'Continue setup'}</button>}</div>}
      {action === 'register_number' && session && <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/30"><p className="text-xs font-semibold text-amber-900 dark:text-amber-200">Meta requires a six-digit WhatsApp two-step verification PIN to register this number.</p><p className="mt-1 text-[11px] leading-5 text-amber-800 dark:text-amber-300">Only continue if you own this test number and it is not currently connected to another production WhatsApp setup. The PIN is sent once to Meta and is never stored.</p><div className="mt-3 flex flex-col gap-2 sm:flex-row"><input value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" aria-label="WhatsApp two-step verification PIN" placeholder="6-digit PIN" className="rounded-lg border border-amber-300 bg-white px-3 py-2 font-mono text-sm dark:border-amber-800 dark:bg-slate-950" /><button type="button" disabled={busy || pin.length !== 6} onClick={() => void registerNumber()} className="inline-flex items-center justify-center gap-2 rounded-lg bg-lime-400 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50">{busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Register verified number</button></div></div>}
      {action === 'registration_pending' && session && <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">Meta accepted the number registration request. Konnector will not submit it again automatically.</p>}
      {action === 'number_verification_required' && <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">Verify this number using Meta’s supported process before retrying. Konnector will not migrate, deregister, or register a number whose status is unclear.</p>}
      {session && selectedPhoneId && phones.length === 0 && ['registration_pending', 'number_verification_required', 'retry_setup'].includes(String(action)) && <button type="button" disabled={busy} onClick={() => void finishSelection()} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold dark:border-slate-700 disabled:opacity-50">{busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} {action === 'retry_setup' ? 'Retry setup' : 'Check number status'}</button>}
      {session && ['processing', 'registering_number', 'configuring_webhooks'].includes(String(session.status)) && <button type="button" disabled={busy} onClick={() => void checkSignupStatus()} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold dark:border-slate-700 disabled:opacity-50">{busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Check setup status</button>}
      {error && <p role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}
      {notice && <p role="status" className="mt-3 rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-200">{notice}</p>}
      {!session && <button type="button" disabled={!available || busy || !preparedSession} onClick={startSignup} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-lime-400 px-4 py-2.5 text-xs font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-50">{busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Workflow className="h-4 w-4" />} {busy ? 'Waiting for Meta…' : currentIntegration ? 'Connect another number' : preparedSession ? 'Connect with Meta' : 'Preparing Meta signup…'}</button>}
      {available && !preparedSession && !session && !busy && <button type="button" onClick={() => void retryPreparation()} className="ml-3 mt-4 text-xs font-semibold text-emerald-700 underline dark:text-lime-300">Prepare signup</button>}
      <p className="mt-3 text-[11px] text-slate-500">Internal testing is limited to Meta-authorized app roles, explicitly allowlisted users, test workspaces, verified assets, opted-in recipients, and recipient restrictions. Production onboarding remains disabled.</p>
    </section>
  );
}
