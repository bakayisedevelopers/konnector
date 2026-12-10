import React, { useState } from 'react';
import { sendEmailVerification } from 'firebase/auth';
import { Building2, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { useApp } from '../contexts/AppContext.tsx';
import { auth } from '../lib/firebase.ts';
import type { CurrencyCode, EnvironmentMode } from '../shared/types.ts';
import { BrandMark } from './BrandMark.tsx';

export function OnboardingWizard() {
  const { user, createWorkspace, logout } = useApp();
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('SaaS & Technology');
  const [country, setCountry] = useState('ZA');
  const [currency, setCurrency] = useState<CurrencyCode>('ZAR');
  const [environmentMode, setEnvironmentMode] = useState<EnvironmentMode>('development');
  const [isReviewWorkspace, setIsReviewWorkspace] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verificationSent, setVerificationSent] = useState(false);

  const handleRefreshVerification = async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    window.location.reload();
  };

  const handleResendVerification = async () => {
    if (!auth.currentUser) return;
    await sendEmailVerification(auth.currentUser);
    setVerificationSent(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await createWorkspace({
        name: name.trim(),
        industry,
        country,
        currency,
        environmentMode,
        isReviewWorkspace,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create workspace.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-between p-6">
      <div className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <BrandMark />
        <button
          type="button"
          onClick={logout}
          className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
        >
          Sign out ({user?.email})
        </button>
      </div>

      <div className="w-full max-w-lg mx-auto my-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-6">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">
            <Building2 className="w-4 h-4" />
            Workspace Setup
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Create your first business workspace
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Every workspace isolates its own WhatsApp connections, API keys, webhooks, conversations, and team roles.
          </p>
        </div>

        {!user?.emailVerified && (
          <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-3">
            <div className="flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Email verification is required before creating workspaces or modifying Firestore records. Check {user?.email} for your verification link.
              </span>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleResendVerification}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-amber-600 text-white hover:bg-amber-700"
              >
                {verificationSent ? 'Email Sent' : 'Resend Email'}
              </button>
              <button
                type="button"
                onClick={handleRefreshVerification}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                I Verified — Refresh
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Workspace / Business Name
            </label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Karoo Logistics Group"
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Country Code
              </label>
              <select
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="ZA">South Africa (ZA)</option>
                <option value="US">United States (US)</option>
                <option value="GB">United Kingdom (GB)</option>
                <option value="NG">Nigeria (NG)</option>
                <option value="KE">Kenya (KE)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Reporting Currency
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="ZAR">ZAR (South African Rand)</option>
                <option value="USD">USD (US Dollar)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Industry
              </label>
              <input
                type="text"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Environment Mode
              </label>
              <select
                value={environmentMode}
                onChange={(e) => setEnvironmentMode(e.target.value as EnvironmentMode)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="development">Development</option>
                <option value="test">Test / Sandbox</option>
                <option value="production">Production</option>
              </select>
            </div>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400 pt-1">
            <input
              type="checkbox"
              checked={isReviewWorkspace}
              onChange={(e) => setIsReviewWorkspace(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>
              Mark as dedicated Meta App Review test workspace (pre-loads App Review verification checklist).
            </span>
          </label>

          <button
            type="submit"
            disabled={loading || !user?.emailVerified}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            {loading ? 'Provisioning Workspace...' : 'Create Workspace'}
          </button>
        </form>
      </div>

      <div className="max-w-5xl w-full mx-auto text-center text-xs text-slate-500">
        You can create additional independent workspaces and switch between them at any time.
      </div>
    </div>
  );
}
