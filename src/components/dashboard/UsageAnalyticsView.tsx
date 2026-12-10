import React, { useEffect, useState } from 'react';
import { useApp } from '../../contexts/AppContext.tsx';
import { loadPricingAndConfig } from '../../lib/firestoreService.ts';
import { DEFAULT_PRICING_MATRIX } from '../../shared/constants.ts';
import type { CurrencyCode, ProviderPricing } from '../../shared/types.ts';

export function UsageAnalyticsView() {
  const { activeWorkspace, bundle } = useApp();
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [currency, setCurrency] = useState<CurrencyCode>(activeWorkspace?.currency || 'ZAR');
  const [pricingRows, setPricingRows] = useState<ProviderPricing[]>([]);

  useEffect(() => {
    loadPricingAndConfig().then((res) => {
      if (res.pricing.length > 0) {
        setPricingRows(res.pricing);
      } else {
        setPricingRows(DEFAULT_PRICING_MATRIX as ProviderPricing[]);
      }
    });
  }, []);

  if (!activeWorkspace) return null;

  const filteredRecords =
    period === 'daily'
      ? bundle.usageRecords.slice(0, 14)
      : period === 'weekly'
        ? bundle.usageRecords.slice(0, 7)
        : bundle.usageRecords;

  const summary = filteredRecords.reduce(
    (acc, r) => {
      acc.incoming += r.incomingMessages;
      acc.outgoing += r.outgoingMessages;
      acc.delivered += r.deliveredMessages;
      acc.failed += r.failedMessages;
      acc.api += r.apiRequests;
      acc.webhooks += r.webhookDeliveries;
      acc.usd += r.estimatedCostUsd;
      acc.zar += r.estimatedCostZar;
      return acc;
    },
    { incoming: 0, outgoing: 0, delivered: 0, failed: 0, api: 0, webhooks: 0, usd: 0, zar: 0 }
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Usage &amp; Cost Analytics
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Workspace-isolated metering. Cost figures are estimates based on configurable rate cards and are distinct from confirmed Meta provider billing.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
            {(['daily', 'weekly', 'monthly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize ${
                  period === p ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-500'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
            {(['ZAR', 'USD'] as CurrencyCode[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCurrency(c)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                  currency === c ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-500'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          { label: 'Incoming Messages', val: summary.incoming },
          { label: 'Outgoing Messages', val: summary.outgoing },
          { label: 'Delivered / Failed', val: `${summary.delivered} / ${summary.failed}` },
          { label: 'API Requests / Webhooks', val: `${summary.api} / ${summary.webhooks}` },
          {
            label: `Estimated Cost (${currency})`,
            val: currency === 'ZAR' ? `R ${summary.zar.toFixed(2)}` : `$${summary.usd.toFixed(4)}`,
          },
        ].map((item) => (
          <div key={item.label} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="text-xs text-slate-500">{item.label}</div>
            <div className="text-xl font-bold font-mono tabular-nums mt-1">{item.val}</div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
          Usage Ledger
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4 font-medium">Date</th>
                <th className="py-3 px-4 font-medium">Category</th>
                <th className="py-3 px-4 font-medium text-right">Incoming</th>
                <th className="py-3 px-4 font-medium text-right">Outgoing</th>
                <th className="py-3 px-4 font-medium text-right">API Calls</th>
                <th className="py-3 px-4 font-medium text-right">Est. Cost ({currency})</th>
                <th className="py-3 px-4 font-medium text-right">Data Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center font-sans text-slate-500">
                    No usage records recorded in this period.
                  </td>
                </tr>
              ) : (
                filteredRecords.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 px-4">{r.date}</td>
                    <td className="py-3 px-4">{r.category}</td>
                    <td className="py-3 px-4 text-right">{r.incomingMessages}</td>
                    <td className="py-3 px-4 text-right">{r.outgoingMessages}</td>
                    <td className="py-3 px-4 text-right">{r.apiRequests}</td>
                    <td className="py-3 px-4 text-right">
                      {currency === 'ZAR' ? `R ${r.estimatedCostZar.toFixed(2)}` : `$${r.estimatedCostUsd.toFixed(4)}`}
                    </td>
                    <td className="py-3 px-4 text-right font-sans">
                      {r.isSimulated ? 'Simulated Test' : 'Live Stored'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Configurable Provider Pricing Reference */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
          Configured Provider Rate Card (Estimate Engine · Configurable by Super Admin)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-4 font-medium">Provider</th>
                <th className="py-2.5 px-4 font-medium">Country</th>
                <th className="py-2.5 px-4 font-medium">Category</th>
                <th className="py-2.5 px-4 font-medium text-right">Rate (USD)</th>
                <th className="py-2.5 px-4 font-medium text-right">Rate (ZAR)</th>
                <th className="py-2.5 px-4 font-medium text-right">Free Allowance</th>
                <th className="py-2.5 px-4 font-medium text-right">Effective</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {pricingRows.map((row) => (
                <tr key={row.id}>
                  <td className="py-2.5 px-4">{row.provider}</td>
                  <td className="py-2.5 px-4">{row.countryCode}</td>
                  <td className="py-2.5 px-4">{row.category}</td>
                  <td className="py-2.5 px-4 text-right">${row.rateUsd.toFixed(4)}</td>
                  <td className="py-2.5 px-4 text-right">R {(row.rateUsd * row.usdToZarRate).toFixed(2)}</td>
                  <td className="py-2.5 px-4 text-right">{row.freeTierAllowance}</td>
                  <td className="py-2.5 px-4 text-right">{row.effectiveDate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
