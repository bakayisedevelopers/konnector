import React from 'react';
import { X } from 'lucide-react';

interface LegalModalProps {
  docType: 'privacy' | 'terms' | null;
  onClose: () => void;
}

export function LegalModal({ docType, onClose }: LegalModalProps) {
  if (!docType) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl max-h-[85vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {docType === 'privacy' ? 'Privacy Policy (Draft — Legal Review Required)' : 'Terms of Service (Draft — Legal Review Required)'}
            </h2>
            <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
              Draft template aligned with South Africa POPIA & international data protection principles. Must be reviewed by legal counsel prior to production launch.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {docType === 'privacy' ? (
            <>
              <section className="space-y-1.5">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">1. Responsible Party & Scope (POPIA Compliance)</h3>
                <p>
                  Konnector processes workspace account records, authentication identifiers, and customer messaging payloads strictly on behalf of registered business workspaces (the Responsible Parties under South Africa’s Protection of Personal Information Act, 4 of 2013 — POPIA).
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">2. Purpose Limitation & Credential Security</h3>
                <p>
                  Channel credentials (including Meta WhatsApp Cloud API access tokens and app secrets) are encrypted server-side and never exposed to browser clients. External developer API keys are stored using irreversible cryptographic SHA-256 hashing.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">3. Data Subject Rights, Retention & Deletion</h3>
                <p>
                  Workspaces configure explicit message retention windows in workspace settings. Users and data subjects may export workspace records, disconnect external channels, delete workspaces, or submit a data deletion request via our Meta Data Deletion Callback endpoint.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">4. Cross-Border Transfers</h3>
                <p>
                  Messages transmitted through Meta’s WhatsApp Cloud API are subject to Meta Platforms, Inc.’s infrastructure routing and business terms. Workspaces are responsible for obtaining valid recipient opt-in consent before initiating outbound communications.
                </p>
              </section>
            </>
          ) : (
            <>
              <section className="space-y-1.5">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">1. Platform Usage & Workspace Isolation</h3>
                <p>
                  Konnector provides multi-tenant APIs, unified inbox tooling, and webhook routing. Each workspace must maintain accurate business registration details and ensure authorized team members hold appropriate role permissions.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">2. Third-Party Messaging Policies</h3>
                <p>
                  Businesses connecting WhatsApp Cloud API must comply with the WhatsApp Business Messaging Policy, Commerce Policy, and Meta App Review guidelines, including enforcing the 24-hour customer service window and honoring user opt-out commands.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">3. Usage Estimates & Future Billing</h3>
                <p>
                  Cost figures shown during the initial preview phase are estimates calculated from configurable provider rate cards and do not constitute binding Meta invoices. Paid subscriptions remain disabled behind platform feature flags until formally enabled.
                </p>
              </section>
              <section className="space-y-1.5">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">4. Security & Acceptable Use</h3>
                <p>
                  Customers may not use Konnector to send unsolicited bulk spam, probe private network resources via webhook URLs, or attempt cross-tenant access.
                </p>
              </section>
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
