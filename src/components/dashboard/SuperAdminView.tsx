import React, { useEffect, useState } from 'react';
import { ShieldCheck, Sliders } from 'lucide-react';
import { collection, doc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { db } from '../../lib/firebase.ts';
import { DEFAULT_PRICING_MATRIX } from '../../shared/constants.ts';
import type { PlatformConfig, ProviderPricing, Workspace } from '../../shared/types.ts';

interface AdminServerOverview {
  platformConfig: PlatformConfig;
  workspaces: Workspace[];
  integrations: Array<{ integrationId: string; workspaceId: string; provider: string; status: string; mode: string }>;
  totalApiKeys: number;
  failedWebhookDeliveries: Array<{ id: string; workspaceId: string; event: string; lastError?: string }>;
}

export function SuperAdminView() {
  const { isSuperAdmin, apiFetch } = useApp();
  const [serverData, setServerData] = useState<AdminServerOverview | null>(null);
  const [fsWorkspaces, setFsWorkspaces] = useState<Workspace[]>([]);
  const [pricing, setPricing] = useState<ProviderPricing[]>([]);
  const [flags, setFlags] = useState({
    embeddedSignupEnabled: false,
    billingEnabled: false,
    aiAgentsEnabled: false,
    metaGraphApiVersion: 'v22.0',
  });
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAdminState = async () => {
    setError(null);
    try {
      const [overview, wsSnap, pricingSnap] = await Promise.all([
        apiFetch<AdminServerOverview>('/api/admin/overview'),
        getDocs(query(collection(db, 'workspaces'), limit(50))),
        getDocs(query(collection(db, 'provider_pricing'), limit(30))),
      ]);
      setServerData(overview);
      setFlags({
        embeddedSignupEnabled: overview.platformConfig.embeddedSignupEnabled,
        billingEnabled: overview.platformConfig.billingEnabled,
        aiAgentsEnabled: overview.platformConfig.aiAgentsEnabled,
        metaGraphApiVersion: overview.platformConfig.metaGraphApiVersion,
      });
      setFsWorkspaces(wsSnap.docs.map((d) => d.data() as Workspace));
      setPricing(
        pricingSnap.empty
          ? (DEFAULT_PRICING_MATRIX as ProviderPricing[])
          : pricingSnap.docs.map((d) => d.data() as ProviderPricing)
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Super Admin telemetry.');
    }
  };

  useEffect(() => {
    if (isSuperAdmin) {
      loadAdminState();
    }
  }, [isSuperAdmin]);

  if (!isSuperAdmin) {
    return (
      <div className="p-8 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
        Access denied. Super Administrator privileges are enforced on the backend and Firestore Security Rules.
      </div>
    );
  }

  const handleSaveFlags = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    await apiFetch('/api/admin/flags', {
      method: 'POST',
      body: JSON.stringify(flags),
    });
    await setDoc(doc(db, 'platform_config', 'global'), {
      id: 'global',
      ...flags,
      updatedAt: serverTimestamp(),
    });
    setStatusMsg('Platform feature flags and Graph API version updated.');
    await loadAdminState();
  };

  const handleWorkspaceStatus = async (wsId: string, status: 'active' | 'suspended') => {
    await updateDoc(doc(db, 'workspaces', wsId), {
      status,
      updatedAt: serverTimestamp(),
    });
    await loadAdminState();
  };

  const handleSeedPricing = async () => {
    for (const row of DEFAULT_PRICING_MATRIX) {
      await setDoc(doc(db, 'provider_pricing', row.id), {
        ...row,
        updatedAt: serverTimestamp(),
      });
    }
    setStatusMsg('Configurable provider pricing table synced to Firestore.');
    await loadAdminState();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Super Administrator Portal
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Platform-wide governance, workspace approval/suspension, feature flags, and configurable pricing. Client secrets are never exposed here.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          <ShieldCheck className="w-4 h-4" /> Server-Verified Admin
        </span>
      </div>

      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Platform Feature Flags */}
      <form
        onSubmit={handleSaveFlags}
        className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Sliders className="w-4 h-4 text-amber-600 dark:text-amber-300" />
          Platform Feature Flags &amp; Meta Graph API Version
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <label className="flex items-center gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <input
              type="checkbox"
              checked={flags.embeddedSignupEnabled}
              onChange={(e) => setFlags({ ...flags, embeddedSignupEnabled: e.target.checked })}
            />
            <span>Meta Embedded Signup</span>
          </label>
          <label className="flex items-center gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <input
              type="checkbox"
              checked={flags.billingEnabled}
              onChange={(e) => setFlags({ ...flags, billingEnabled: e.target.checked })}
            />
            <span>Commercial Billing</span>
          </label>
          <label className="flex items-center gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <input
              type="checkbox"
              checked={flags.aiAgentsEnabled}
              onChange={(e) => setFlags({ ...flags, aiAgentsEnabled: e.target.checked })}
            />
            <span>AI Agents Module</span>
          </label>
          <div className="flex items-center gap-2">
            <span className="text-slate-500">Graph API:</span>
            <input
              type="text"
              value={flags.metaGraphApiVersion}
              onChange={(e) => setFlags({ ...flags, metaGraphApiVersion: e.target.value })}
              className="w-24 px-2.5 py-1.5 font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>
        <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300">
          Save Platform Flags
        </button>
      </form>

      {/* Workspaces Governance Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
          Registered Workspaces ({fsWorkspaces.length}) · Active API Keys on Server: {serverData?.totalApiKeys ?? 0}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4 font-medium">Workspace</th>
                <th className="py-3 px-4 font-medium">Mode</th>
                <th className="py-3 px-4 font-medium">Currency</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Governance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {fsWorkspaces.map((ws) => (
                <tr key={ws.id}>
                  <td className="py-3 px-4 font-medium">
                    {ws.name} <span className="font-mono text-slate-500">({ws.id})</span>
                  </td>
                  <td className="py-3 px-4 font-mono">{ws.environmentMode}</td>
                  <td className="py-3 px-4 font-mono">{ws.currency}</td>
                  <td className="py-3 px-4">{ws.status}</td>
                  <td className="py-3 px-4 text-right space-x-2">
                    {ws.status !== 'active' ? (
                      <button
                        type="button"
                        onClick={() => handleWorkspaceStatus(ws.id, 'active')}
                        className="text-emerald-600 hover:underline"
                      >
                        Approve / Activate
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleWorkspaceStatus(ws.id, 'suspended')}
                        className="text-red-600 hover:underline"
                      >
                        Suspend
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pricing Configuration */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between">
        <div className="text-xs">
          <div className="font-semibold">Provider Pricing Matrix ({pricing.length} rules)</div>
          <p className="text-slate-500">Persist default configurable USD/ZAR rate card to Firestore.</p>
        </div>
        <button
          type="button"
          onClick={handleSeedPricing}
          className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          Sync Default Pricing to Firestore
        </button>
      </div>
    </div>
  );
}
