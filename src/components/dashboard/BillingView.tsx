import React from 'react';
import { CreditCard, ShieldCheck } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';

export function BillingView() {
  const { activeWorkspace, runtimeConfig } = useApp();
  if (!activeWorkspace) return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Billing &amp; Plan Architecture
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Billing is currently disabled by feature flag during the MVP phase. No payment details are collected.
        </p>
      </div>

      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
        <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
          <div className="font-semibold text-slate-900 dark:text-slate-100">
            Active Entitlement Mode: MVP Preview (Feature Flag: {runtimeConfig.billingEnabled ? 'Enabled' : 'Disabled'})
          </div>
          <p>
            Workspaces are provisioned manually by platform administrators during Phase 1 without requiring credit cards. Subscription tiers, usage metering, promotional credits, and invoices are pre-modeled for Phase 5 commercialization.
          </p>
        </div>
      </div>

      <div className="grid md:grid-cols-3 gap-4">
        {[
          {
            name: 'MVP Preview',
            target: 'For active Phase 1 validation teams',
            price: 'Free (Feature-flagged)',
            limits: 'Up to 10,000 test/preview events · 2 WhatsApp connections · Full REST API',
          },
          {
            name: 'Growth (Phase 5 Planned)',
            target: 'For scaling multi-channel operations',
            price: 'Usage + Platform Tier',
            limits: 'Unlimited workspaces · Multi-agent routing · Priority webhook retries',
          },
          {
            name: 'Enterprise (Phase 5 Planned)',
            target: 'For regulated high-volume organizations',
            price: 'Custom Agreement',
            limits: 'Dedicated KMS keys · Custom data retention · SLA & Tech Provider support',
          },
        ].map((tier) => (
          <div key={tier.name} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <CreditCard className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              {tier.name}
            </div>
            <div className="text-xs text-slate-500">{tier.target}</div>
            <div className="text-lg font-bold font-mono">{tier.price}</div>
            <div className="text-xs text-slate-600 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
              {tier.limits}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
