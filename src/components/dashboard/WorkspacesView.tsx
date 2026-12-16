import React, { useState } from 'react';
import { Building2, Check, Plus, ShieldCheck } from 'lucide-react';
import { useApp } from '../../contexts/AppContext.tsx';
import type { CurrencyCode, EnvironmentMode } from '../../shared/types.ts';

export function WorkspacesView({ onOpenDetails }: { onOpenDetails: (workspaceId: string) => void }) {
  const { workspaces, activeWorkspace, setActiveWorkspaceId, createWorkspace } = useApp();
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('E-Commerce');
  const [country, setCountry] = useState('ZA');
  const [currency, setCurrency] = useState<CurrencyCode>('ZAR');
  const [environmentMode, setEnvironmentMode] = useState<EnvironmentMode>('development');
  const [isReviewWorkspace, setIsReviewWorkspace] = useState(false);
  const [creating, setCreating] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      await createWorkspace({ name: name.trim(), industry, country, currency, environmentMode, isReviewWorkspace });
      setName('');
      setShowCreate(false);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Workspaces
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Switch between isolated business tenants or provision a new workspace.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 self-start"
        >
          <Plus className="w-4 h-4" />
          New Workspace
        </button>
      </div>

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Create Independent Workspace</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <input
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Business name"
              className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <input
              type="text"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              placeholder="Industry"
              className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="ZAR">ZAR (South African Rand)</option>
              <option value="USD">USD (US Dollar)</option>
            </select>
            <select
              value={environmentMode}
              onChange={(e) => setEnvironmentMode(e.target.value as EnvironmentMode)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="development">Development</option>
              <option value="test">Test / Meta App Review</option>
              <option value="production">Production</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <input
              type="checkbox"
              checked={isReviewWorkspace}
              onChange={(e) => setIsReviewWorkspace(e.target.checked)}
            />
            Dedicated Meta App Review test workspace
          </label>
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300"
            >
              {creating ? 'Creating...' : 'Create Workspace'}
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
        {workspaces.map((ws) => {
          const isActive = ws.id === activeWorkspace?.id;
          return (
            <div
              key={ws.id}
              className={`p-5 rounded-xl border bg-white dark:bg-slate-900 flex flex-col justify-between space-y-4 ${
                isActive
                  ? 'border-lime-500 ring-1 ring-lime-500'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <Building2 className="w-4 h-4 text-emerald-700 dark:text-lime-400" />
                    {ws.name}
                  </div>
                  {isActive && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-lime-400">
                      <Check className="w-3.5 h-3.5" /> Active
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 font-mono">
                  {ws.id} · {ws.environmentMode} · {ws.currency}
                </div>
                {ws.isReviewWorkspace && (
                  <div className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="w-3.5 h-3.5" /> Meta App Review Test Workspace
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isActive}
                  onClick={() => setActiveWorkspaceId(ws.id)}
                  className="py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  {isActive ? 'Selected' : 'Switch'}
                </button>
                <button
                  type="button"
                  onClick={() => { setActiveWorkspaceId(ws.id); onOpenDetails(ws.id); }}
                  className="py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300"
                >
                  Details
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
