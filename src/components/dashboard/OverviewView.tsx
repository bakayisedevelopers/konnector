import React, { useState } from 'react';
import { Activity, ArrowUpRight, CheckCircle2, Globe, KeyRound, MessageSquare, Webhook } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';
import type { CurrencyCode } from '../../shared/types.ts';

interface OverviewViewProps {
  onNavigate: (tab: string) => void;
}

export function OverviewView({ onNavigate }: OverviewViewProps) {
  const { activeWorkspace, bundle, loadingBundle } = useApp();
  const [currency, setCurrency] = useState<CurrencyCode>(activeWorkspace?.currency || 'ZAR');

  if (!activeWorkspace) return null;

  const connectedIntegrations = bundle.integrations.filter((i) => i.status === 'connected');
  const totals = bundle.usageRecords.reduce(
    (acc, r) => {
      acc.sent += r.outgoingMessages;
      acc.received += r.incomingMessages;
      acc.delivered += r.deliveredMessages;
      acc.failed += r.failedMessages;
      acc.apiRequests += r.apiRequests;
      acc.webhooks += r.webhookDeliveries;
      acc.costUsd += r.estimatedCostUsd;
      acc.costZar += r.estimatedCostZar;
      if (r.isSimulated) acc.hasSimulated = true;
      return acc;
    },
    { sent: 0, received: 0, delivered: 0, failed: 0, apiRequests: 0, webhooks: 0, costUsd: 0, costZar: 0, hasSimulated: false }
  );

  const deliveryRate =
    totals.sent > 0 ? `${((totals.delivered / totals.sent) * 100).toFixed(1)}%` : '—';
  const formattedCost =
    currency === 'ZAR' ? `R ${totals.costZar.toFixed(2)}` : `$${totals.costUsd.toFixed(4)}`;

  const recentDates = bundle.usageRecords.slice(0, 7).reverse();
  const maxBar = Math.max(10, ...recentDates.map((r) => r.outgoingMessages + r.incomingMessages));

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {activeWorkspace.name} Overview
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Environment: {activeWorkspace.environmentMode} · {activeWorkspace.country || 'ZA'} ·{' '}
            {totals.hasSimulated ? 'Includes clearly labeled test simulation metrics' : 'Live stored workspace telemetry'}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 self-start">
          {(['ZAR', 'USD'] as CurrencyCode[]).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCurrency(c)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                currency === c
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {loadingBundle ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              label: 'Connected Integrations',
              value: String(connectedIntegrations.length),
              sub: `${bundle.integrations.length} total configured`,
              icon: Globe,
              iconColor: 'text-emerald-600 dark:text-lime-400',
              hoverBorder: 'hover:border-lime-500 dark:hover:border-lime-400',
              action: () => onNavigate('integrations'),
            },
            {
              label: 'Messages Sent / Received',
              value: `${totals.sent} / ${totals.received}`,
              sub: `Delivery rate ${deliveryRate}`,
              icon: MessageSquare,
              iconColor: 'text-amber-600 dark:text-amber-300',
              hoverBorder: 'hover:border-amber-400 dark:hover:border-amber-400',
              action: () => onNavigate('inbox'),
            },
            {
              label: 'API Requests & Webhooks',
              value: `${totals.apiRequests} / ${totals.webhooks}`,
              sub: `${bundle.apiKeys.filter((k) => k.status === 'active').length} active API keys`,
              icon: KeyRound,
              iconColor: 'text-orange-600 dark:text-orange-400',
              hoverBorder: 'hover:border-orange-400 dark:hover:border-orange-400',
              action: () => onNavigate('api-keys'),
            },
            {
              label: `Estimated Cost (${currency})`,
              value: formattedCost,
              sub: 'Estimated rate card · Not a Meta invoice',
              icon: Activity,
              iconColor: 'text-rose-600 dark:text-rose-400',
              hoverBorder: 'hover:border-rose-400 dark:hover:border-rose-400',
              action: () => onNavigate('usage'),
            },
          ].map((kpi) => (
            <button
              key={kpi.label}
              type="button"
              onClick={kpi.action}
              className={`text-left p-5 rounded-xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 ${kpi.hoverBorder} transition-colors space-y-2`}
            >
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>{kpi.label}</span>
                <kpi.icon className={`w-4 h-4 ${kpi.iconColor}`} />
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                {kpi.value}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span className="truncate">{kpi.sub}</span>
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
              </div>
            </button>
          ))}
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        {/* Usage Trend Chart */}
        <div className="lg:col-span-7 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Messaging &amp; Traffic Trend
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Stored daily workspace message counts (inbound + outbound)
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('usage')}
              className="text-xs font-medium text-emerald-700 dark:text-lime-400 hover:underline"
            >
              Detailed Report
            </button>
          </div>

          {recentDates.length === 0 ? (
            <div className="h-44 flex flex-col items-center justify-center text-center border border-dashed border-stone-200 dark:border-zinc-800 rounded-lg p-6 space-y-2">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No message traffic recorded yet</p>
              <p className="text-xs text-slate-500 max-w-sm">
                Connect a WhatsApp Cloud API channel or test integration and send your first message to populate real-time usage trends.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('integrations')}
                className="mt-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300"
              >
                Configure WhatsApp
              </button>
            </div>
          ) : (
            <div className="h-44 flex items-end gap-3 pt-4">
              {recentDates.map((rec, idx) => {
                const total = rec.outgoingMessages + rec.incomingMessages;
                const heightPct = Math.max(8, Math.round((total / maxBar) * 100));
                const barTone =
                  idx % 3 === 0
                    ? 'bg-gradient-to-t from-emerald-500 to-lime-400'
                    : idx % 3 === 1
                      ? 'bg-gradient-to-t from-amber-500 to-yellow-300'
                      : 'bg-gradient-to-t from-orange-500 to-amber-300';
                return (
                  <div key={rec.id} className="flex-1 flex flex-col items-center gap-2">
                    <div className="text-[11px] font-mono tabular-nums text-slate-500">{total}</div>
                    <div className="w-full bg-stone-100 dark:bg-zinc-800 rounded-md h-28 flex items-end overflow-hidden">
                      <div
                        className={`w-full ${barTone} rounded-md transition-all`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">{rec.date.slice(5)}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Integration Health & Webhook Activity */}
        <div className="lg:col-span-5 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Integration Health
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('integrations')}
              className="text-xs font-medium text-emerald-700 dark:text-lime-400 hover:underline"
            >
              Manage
            </button>
          </div>

          {bundle.integrations.length === 0 ? (
            <div className="p-5 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-2">
              <p className="text-xs text-slate-500">No channels connected in this workspace.</p>
              <button
                type="button"
                onClick={() => onNavigate('integrations')}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Browse Marketplace
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {bundle.integrations.map((intg) => (
                <div key={intg.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {intg.label}
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {intg.provider} · {intg.mode} · {intg.displayPhoneNumber || intg.phoneNumberId || 'Pending'}
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {intg.status}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Webhook className="w-3.5 h-3.5" />
              {bundle.webhooks.length} registered webhook endpoints
            </span>
            <button
              type="button"
              onClick={() => onNavigate('webhooks')}
              className="text-emerald-700 dark:text-lime-400 hover:underline"
            >
              Inspect logs
            </button>
          </div>
        </div>
      </div>

      {/* Recent Activity */}
      <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recent Workspace Activity
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('logs')}
            className="text-xs font-medium text-emerald-700 dark:text-lime-400 hover:underline"
          >
            View All Logs
          </button>
        </div>

        {bundle.auditLogs.length === 0 ? (
          <p className="text-xs text-slate-500">No audit events recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {bundle.auditLogs.slice(0, 6).map((log) => (
              <div key={log.id} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                <div className="min-w-0">
                  <span className="font-medium text-slate-900 dark:text-slate-100">{log.actorName}</span>{' '}
                  <span className="text-slate-600 dark:text-slate-400">{log.summary}</span>
                </div>
                <span className="font-mono text-slate-500 shrink-0">{log.action}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
