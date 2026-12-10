import React, { useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, Plus, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';
import { logWorkspaceAudit, makeSafeId, saveIntegrationMeta } from '../../lib/firestoreService.ts';
import { deleteDoc, doc } from 'firebase/firestore';
import { db } from '../../lib/firebase.ts';
import { canManageIntegrationsAndKeys, PROVIDER_CATALOG } from '../../shared/constants.ts';
import type { EnvironmentMode, Integration } from '../../shared/types.ts';

interface IntegrationsViewProps {
  onOpenDocs: () => void;
}

export function IntegrationsView({ onOpenDocs }: IntegrationsViewProps) {
  const { activeWorkspace, activeRole, user, bundle, runtimeConfig, apiFetch, refreshBundle } = useApp();
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [tab, setTab] = useState<'manual' | 'embedded'>('manual');
  const [label, setLabel] = useState('Primary WhatsApp Business');
  const [wabaId, setWabaId] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [metaAppId, setMetaAppId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [mode, setMode] = useState<EnvironmentMode>('development');
  const [graphApiVersion, setGraphApiVersion] = useState(runtimeConfig.metaGraphApiVersion || 'v22.0');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  if (!activeWorkspace) return null;
  const canEdit = canManageIntegrationsAndKeys(activeRole);
  const whatsappConnections = bundle.integrations.filter((i) => i.provider === 'whatsapp');

  const fillTestSimulation = () => {
    setLabel('WhatsApp Test Sandbox');
    setWabaId('102938475601928');
    setPhoneNumberId('987654321098765');
    setMetaAppId('445566778899001');
    setAccessToken('TEST_SIMULATION_TOKEN');
    setAppSecret('konnector_test_app_secret_123456');
    setMode('test');
    setError(null);
  };

  const handleManualConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSubmitting(true);
    setError(null);
    setStatusMessage(null);
    const integrationId = makeSafeId('int_wa');
    try {
      const res = await apiFetch<{ integration: Integration; validation: { displayPhoneNumber?: string } }>(
        '/api/integrations/whatsapp/manual',
        {
          method: 'POST',
          body: JSON.stringify({
            workspaceId: activeWorkspace.id,
            integrationId,
            label: label.trim(),
            wabaId: wabaId.trim(),
            phoneNumberId: phoneNumberId.trim(),
            metaAppId: metaAppId.trim(),
            accessToken: accessToken.trim(),
            appSecret: appSecret.trim(),
            mode,
            graphApiVersion: graphApiVersion.trim(),
          }),
        }
      );

      await saveIntegrationMeta(activeWorkspace.id, {
        id: integrationId,
        workspaceId: activeWorkspace.id,
        provider: 'whatsapp',
        label: label.trim(),
        onboardingMethod: mode === 'test' && accessToken === 'TEST_SIMULATION_TOKEN' ? 'test_simulation' : 'manual',
        mode,
        status: 'connected',
        wabaId: wabaId.trim(),
        phoneNumberId: phoneNumberId.trim(),
        displayPhoneNumber: res.validation?.displayPhoneNumber || phoneNumberId.trim(),
        metaAppId: metaAppId.trim(),
        graphApiVersion: graphApiVersion.trim(),
        hasStoredCredentials: true,
        healthStatus: 'healthy',
        createdBy: user.uid,
      });

      await logWorkspaceAudit(
        activeWorkspace.id,
        'integration.connected',
        'integration',
        `Connected WhatsApp Cloud API "${label.trim()}" (${mode})`,
        integrationId
      );
      await refreshBundle();
      setConnectModalOpen(false);
      setAccessToken('');
      setAppSecret('');
      setStatusMessage(`Connected "${label.trim()}" and stored encrypted credentials on server.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to validate WhatsApp credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleValidate = async (integrationId: string) => {
    setStatusMessage(null);
    setError(null);
    try {
      const res = await apiFetch<{ validation: { valid: boolean; displayPhoneNumber?: string; errorMessage?: string } }>(
        `/api/integrations/whatsapp/${integrationId}/validate`,
        { method: 'POST' }
      );
      setStatusMessage(
        res.validation.valid
          ? `Connection verified: ${res.validation.displayPhoneNumber || 'Healthy'}`
          : `Validation failed: ${res.validation.errorMessage}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation check failed.');
    }
  };

  const handleDisconnect = async (integration: Integration) => {
    setStatusMessage(null);
    setError(null);
    try {
      await apiFetch(`/api/integrations/whatsapp/${integration.id}`, { method: 'DELETE' });
      await deleteDoc(doc(db, 'workspaces', activeWorkspace.id, 'integrations', integration.id));
      await logWorkspaceAudit(
        activeWorkspace.id,
        'integration.disconnected',
        'integration',
        `Disconnected WhatsApp integration "${integration.label}" and purged credentials`,
        integration.id
      );
      await refreshBundle();
      setStatusMessage(`Disconnected "${integration.label}" and wiped server credentials.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disconnect integration.');
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Integrations Marketplace
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Connect direct channel adapters to {activeWorkspace.name}. Sensitive tokens are encrypted server-side and never returned to browsers.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setConnectModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 self-start"
          >
            <Plus className="w-4 h-4" />
            Connect WhatsApp Cloud API
          </button>
        )}
      </div>

      {statusMessage && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMessage}
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Active WhatsApp Connections */}
      {whatsappConnections.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Connected WhatsApp Business Numbers ({whatsappConnections.length})
          </h2>
          <div className="grid md:grid-cols-2 gap-4">
            {whatsappConnections.map((conn) => (
              <div
                key={conn.id}
                className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{conn.label}</div>
                    <div className="text-xs text-slate-500 font-mono mt-0.5">
                      ID: {conn.id} · {conn.mode} · Graph {conn.graphApiVersion || 'v22.0'}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" /> {conn.status}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono">
                  <div>WABA: {conn.wabaId || '—'}</div>
                  <div>Phone ID: {conn.phoneNumberId || '—'}</div>
                </div>
                <div className="flex items-center gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => handleValidate(conn.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Validate Health
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => handleDisconnect(conn)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Disconnect
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Full Provider Marketplace */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {PROVIDER_CATALOG.map((provider) => {
          const count = bundle.integrations.filter((i) => i.provider === provider.id).length;
          return (
            <div
              key={provider.id}
              className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between space-y-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{provider.name}</h3>
                  <span
                    className={`text-xs font-medium ${
                      provider.implemented
                        ? count > 0
                          ? 'text-emerald-700 dark:text-lime-400'
                          : 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-500'
                    }`}
                  >
                    {provider.implemented ? (count > 0 ? `Connected (${count})` : 'Not connected') : 'Coming soon'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{provider.description}</p>
                <div className="text-[11px] text-slate-500">
                  {provider.capabilities.join(' · ')}
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
                {provider.implemented ? (
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setConnectModalOpen(true)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 disabled:opacity-50"
                  >
                    {count > 0 ? 'Add Connection' : 'Connect'}
                  </button>
                ) : (
                  <span className="text-xs text-slate-400">Scheduled Phase 3</span>
                )}
                <button
                  type="button"
                  onClick={onOpenDocs}
                  className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-lime-400"
                >
                  Docs <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* WhatsApp Onboarding Modal */}
      {connectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Connect WhatsApp Cloud API (Direct Meta Graph API)
                </h2>
                <p className="text-xs text-slate-500">
                  No Twilio or intermediary BSPs. Credentials are AES-256-GCM encrypted server-side.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConnectModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 pt-4 flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <button
                type="button"
                onClick={() => setTab('manual')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                  tab === 'manual'
                    ? 'bg-lime-400 text-slate-950'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium'
                }`}
              >
                Method A: Manual Connection
              </button>
              <button
                type="button"
                onClick={() => setTab('embedded')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                  tab === 'embedded'
                    ? 'bg-lime-400 text-slate-950'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium'
                }`}
              >
                Method B: Meta Embedded Signup
              </button>
            </div>

            <div className="p-6 overflow-y-auto">
              {tab === 'manual' ? (
                <form onSubmit={handleManualConnect} className="space-y-4">
                  <div className="flex items-center justify-between p-3 rounded-lg bg-amber-50/70 dark:bg-zinc-950 border border-amber-200 dark:border-zinc-800">
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      Testing locally or preparing Meta App Review? Load clearly labeled test sandbox credentials.
                    </div>
                    <button
                      type="button"
                      onClick={fillTestSimulation}
                      className="px-3 py-1.5 text-xs font-semibold rounded-md border border-amber-400 dark:border-amber-600 text-amber-800 dark:text-amber-300 bg-amber-100/60 dark:bg-amber-950/30 whitespace-nowrap shrink-0"
                    >
                      Use Test Sandbox
                    </button>
                  </div>

                  {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                      {error}
                    </div>
                  )}

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium mb-1">Connection Label</label>
                      <input
                        type="text"
                        required
                        value={label}
                        onChange={(e) => setLabel(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Environment Mode</label>
                      <select
                        value={mode}
                        onChange={(e) => setMode(e.target.value as EnvironmentMode)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="development">Development</option>
                        <option value="test">Test Simulation</option>
                        <option value="production">Production</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-medium mb-1">WABA ID</label>
                      <input
                        type="text"
                        required
                        value={wabaId}
                        onChange={(e) => setWabaId(e.target.value)}
                        placeholder="102938475601928"
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Phone Number ID</label>
                      <input
                        type="text"
                        required
                        value={phoneNumberId}
                        onChange={(e) => setPhoneNumberId(e.target.value)}
                        placeholder="987654321098765"
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Meta App ID</label>
                      <input
                        type="text"
                        required
                        value={metaAppId}
                        onChange={(e) => setMetaAppId(e.target.value)}
                        placeholder="445566778899001"
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium mb-1">System User Access Token</label>
                      <input
                        type="password"
                        required
                        value={accessToken}
                        onChange={(e) => setAccessToken(e.target.value)}
                        placeholder="EAAG..."
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Meta App Secret (for Webhook HMAC)</label>
                      <input
                        type="password"
                        required
                        value={appSecret}
                        onChange={(e) => setAppSecret(e.target.value)}
                        placeholder="App Secret"
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">Meta Graph API Version</label>
                    <input
                      type="text"
                      value={graphApiVersion}
                      onChange={(e) => setGraphApiVersion(e.target.value)}
                      className="w-36 px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>

                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">Webhook Configuration in Meta App Dashboard</div>
                    <div className="font-mono">Callback URL: {window.location.origin}/api/webhooks/meta</div>
                    <div className="font-mono">Verify Token: Configured via META_WEBHOOK_VERIFY_TOKEN env var</div>
                  </div>

                  <div className="flex justify-end gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setConnectModalOpen(false)}
                      className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 disabled:opacity-50"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {submitting ? 'Validating & Encrypting...' : 'Validate & Connect'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-4 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">
                        Feature Flag Status: {runtimeConfig.embeddedSignupEnabled ? 'Enabled' : 'Disabled (Phase 2)'}
                      </span>
                      <p className="mt-1">
                        Meta Embedded Signup requires approved Meta Business Verification, Tech Provider onboarding, `whatsapp_business_messaging` + `whatsapp_business_management` App Review, and `META_APP_ID` + `META_EMBEDDED_SIGNUP_CONFIG_ID`.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Prepared Embedded Signup Flow
                    </h3>
                    <ol className="list-decimal pl-4 space-y-1">
                      <li>Load Meta JavaScript SDK (`FB.init`) with `META_APP_ID` and launch Facebook Login for Business using `META_EMBEDDED_SIGNUP_CONFIG_ID`.</li>
                      <li>Capture authorization code and post to `/api/integrations/whatsapp/embedded-signup/exchange`.</li>
                      <li>Backend exchanges code for a system user token using `META_APP_SECRET`, discovers WABA &amp; Phone Number IDs, subscribes webhooks, and encrypts credentials in the vault.</li>
                    </ol>
                  </div>

                  <button
                    type="button"
                    disabled={!runtimeConfig.embeddedSignupEnabled}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 disabled:opacity-40"
                  >
                    {runtimeConfig.embeddedSignupEnabled
                      ? 'Launch Meta Embedded Signup'
                      : 'Disabled Until Meta App Review Approval'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
