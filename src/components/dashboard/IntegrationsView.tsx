import React from 'react';
import { CheckCircle2, ExternalLink, ShieldAlert } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';
import { PROVIDER_CATALOG } from '../../shared/constants.ts';
import { isInternalMetaTestWorkspace, isVerifiedInternalMetaIntegration, selectWorkspaceWhatsAppIntegration } from '../../lib/internalMetaWorkspace.ts';

interface IntegrationsViewProps {
  onOpenDocs: () => void;
}

export function IntegrationsView({ onOpenDocs }: IntegrationsViewProps) {
  const { activeWorkspace, bundle, isSuperAdmin, verifiedInternalMetaWorkspaces, setActiveWorkspaceId } = useApp();
  if (!activeWorkspace) return null;
  const whatsappConnections = bundle.integrations.filter((item) => item.provider === 'whatsapp');
  const internalTestConnection = selectWorkspaceWhatsAppIntegration(activeWorkspace, whatsappConnections);
  const isReviewWorkspace = isInternalMetaTestWorkspace(activeWorkspace);
  const canonicalTestWorkspace = verifiedInternalMetaWorkspaces.length === 1 && verifiedInternalMetaWorkspaces[0].id !== activeWorkspace.id
    ? verifiedInternalMetaWorkspaces[0] : null;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Integrations</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          {canonicalTestWorkspace
            ? `The verified internal Meta test integration is stored in ${canonicalTestWorkspace.name}; this workspace has no copy.`
            : isReviewWorkspace
            ? internalTestConnection
              ? `Verified internal Meta test integration in ${activeWorkspace.name}. Customer onboarding remains disabled.`
              : `Internal Meta test assets are available, but no verified integration is stored in ${activeWorkspace.name}. Customer onboarding remains disabled.`
            : `Connections available to ${activeWorkspace.name}. Customer onboarding remains disabled while Meta approval is pending.`}
        </p>
      </div>

      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p className="font-semibold">{internalTestConnection ? 'Verified internal Meta test integration' : 'WhatsApp customer connections are not open.'}</p>
          <p className="mt-1">{internalTestConnection
            ? 'This server-managed test connection is limited to authorized test recipients. Only Meta-approved templates and valid consent can be used for live messaging.'
            : canonicalTestWorkspace
              ? `The verified test connection belongs to ${canonicalTestWorkspace.name}; this workspace does not contain its integration or templates.`
              : 'The platform administrator can configure the isolated Meta test account in the Super Admin Portal. A review-workspace flag alone does not mean a WhatsApp connection is configured.'}</p>
          {canonicalTestWorkspace && <button type="button" onClick={() => setActiveWorkspaceId(canonicalTestWorkspace.id)} className="mt-2 underline">Open canonical test workspace</button>}
          {isSuperAdmin && <a className="mt-2 inline-block underline" href="https://admin.konnector.bakayise.com">Open the admin portal</a>}
        </div>
      </div>

      {whatsappConnections.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">WhatsApp connections</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {whatsappConnections.map((connection) => {
              const isConnected = connection.id === 'internal_meta_test'
                ? isVerifiedInternalMetaIntegration(activeWorkspace, connection)
                : connection.status === 'connected';
              const displayedStatus = isConnected
                ? 'connected'
                : connection.id === 'internal_meta_test' && connection.status === 'connected'
                  ? 'validation required'
                  : connection.status;
              return (
              <div key={connection.id} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{connection.label}</div>
                    <div className="mt-1 font-mono text-xs text-slate-500">{connection.mode} · Graph {connection.graphApiVersion || 'v22.0'}</div>
                  </div>
                  <span className={`inline-flex items-center gap-1 text-xs font-medium ${isConnected ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'}`}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> {displayedStatus}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 font-mono text-xs text-slate-600 dark:text-slate-400">
                  <div>WABA: {connection.wabaId || '—'}</div>
                  <div>Phone ID: {connection.phoneNumberId || '—'}</div>
                  <div>Number: {connection.displayPhoneNumber || '—'}</div>
                  <div>Health: {connection.healthStatus || 'unknown'}</div>
                </div>
                {connection.mode === 'test' && <p className="text-xs text-slate-500">Internal test connection. Test sends are limited to the platform administrator’s allowlist.</p>}
              </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {PROVIDER_CATALOG.map((provider) => {
          const count = bundle.integrations.filter((integration) => integration.provider === provider.id && integration.status === 'connected' &&
            (integration.id !== 'internal_meta_test' || isVerifiedInternalMetaIntegration(activeWorkspace, integration))).length;
          return (
            <div key={provider.id} className="flex flex-col justify-between space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{provider.name}</h3>
                  <span className={`text-xs font-medium ${provider.implemented && count ? 'text-emerald-700 dark:text-lime-400' : 'text-slate-500'}`}>
                    {provider.implemented ? (count ? `Connected (${count})` : 'Not connected') : 'Coming soon'}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">{provider.description}</p>
                <div className="text-[11px] text-slate-500">{provider.capabilities.join(' · ')}</div>
              </div>
              <div className="flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                <span className="text-xs text-slate-500">{provider.id === 'whatsapp' && internalTestConnection
                  ? 'Internal test connection · recipient restricted'
                  : provider.implemented ? 'Customer connection setup is restricted' : 'Planned integration'}</span>
                <button type="button" onClick={onOpenDocs} className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-emerald-700 dark:text-slate-400 dark:hover:text-lime-400">
                  Docs <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
