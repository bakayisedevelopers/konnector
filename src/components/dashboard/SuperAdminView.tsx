import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Building2,
  Check,
  ChevronRight,
  CircleDollarSign,
  ExternalLink,
  LayoutDashboard,
  LogOut,
  RefreshCw,
  Search,
  Settings2,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wifi,
  XCircle,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { collection, doc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { db } from '../../lib/firebase.ts';
import { DEFAULT_PRICING_MATRIX } from '../../shared/constants.ts';
import type { PlatformConfig, ProviderPricing, Workspace } from '../../shared/types.ts';
import { MetaTestDiagnostics } from './MetaTestDiagnostics.tsx';
import { MetaReviewWorkspaceAccess } from './MetaReviewWorkspaceAccess.tsx';
import { MetaEmbeddedSignupAdmin } from './MetaEmbeddedSignupAdmin.tsx';
import { BakayiseAccountMenu } from '../BakayiseAccountMenu.tsx';

interface AdminServerOverview {
  platformConfig: PlatformConfig;
  workspaces: Workspace[];
  integrations: Array<{ integrationId: string; workspaceId: string; provider: string; status: string; mode: string }>;
  totalApiKeys: number;
  failedWebhookDeliveries: Array<{ id: string; workspaceId: string; event: string; lastError?: string }>;
}

const NAV_ITEMS: Array<{ id: string; label: string; icon: LucideIcon }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'meta-test', label: 'WhatsApp test lab', icon: Wifi },
  { id: 'workspaces', label: 'Workspaces', icon: Building2 },
  { id: 'platform-settings', label: 'Platform settings', icon: Settings2 },
  { id: 'embedded-signup', label: 'Embedded Signup', icon: Wifi },
  { id: 'pricing', label: 'Pricing', icon: CircleDollarSign },
];

function AdminStatCard({
  label,
  value,
  detail,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string | number;
  detail: string;
  icon: LucideIcon;
  tone: 'lime' | 'blue' | 'violet' | 'amber';
}) {
  const iconTone = {
    lime: 'bg-lime-100 text-lime-800 dark:bg-lime-300/10 dark:text-lime-300',
    blue: 'bg-sky-100 text-sky-800 dark:bg-sky-300/10 dark:text-sky-300',
    violet: 'bg-violet-100 text-violet-800 dark:bg-violet-300/10 dark:text-violet-300',
    amber: 'bg-amber-100 text-amber-800 dark:bg-amber-300/10 dark:text-amber-300',
  }[tone];

  return (
    <article className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-900/[0.025] dark:border-white/10 dark:bg-[#111a15]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">{label}</p>
          <p className="mt-3 text-3xl font-semibold tracking-tight text-slate-950 dark:text-white tabular-nums">{value}</p>
        </div>
        <span className={`grid h-10 w-10 place-items-center rounded-xl ${iconTone}`}><Icon className="h-5 w-5" /></span>
      </div>
      <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">{detail}</p>
    </article>
  );
}

function SectionHeading({
  eyebrow,
  title,
  description,
  icon: Icon,
}: {
  eyebrow: string;
  title: string;
  description: string;
  icon: LucideIcon;
}) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-900 text-lime-300 dark:bg-lime-300/10 dark:text-lime-300">
        <Icon className="h-5 w-5" />
      </span>
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-700 dark:text-lime-300">{eyebrow}</p>
        <h2 className="mt-1 text-lg font-semibold tracking-tight text-slate-950 dark:text-white">{title}</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600 dark:text-slate-400">{description}</p>
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const active = status.toLowerCase() === 'active';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${active
      ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-400/10 dark:text-emerald-300'
      : 'bg-amber-50 text-amber-800 dark:bg-amber-400/10 dark:text-amber-300'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-500' : 'bg-amber-500'}`} />
      {status || 'unknown'}
    </span>
  );
}

export function SuperAdminView() {
  const { isSuperAdmin, apiFetch, user, centralUser, logout } = useApp();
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
  const [loading, setLoading] = useState(true);
  const [savingFlags, setSavingFlags] = useState(false);
  const [savingPricing, setSavingPricing] = useState(false);
  const [workspaceAction, setWorkspaceAction] = useState<string | null>(null);
  const [workspaceSearch, setWorkspaceSearch] = useState('');
  const [activeSection, setActiveSection] = useState('overview');

  const loadAdminState = useCallback(async () => {
    setLoading(true);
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
      setError(err instanceof Error ? err.message : 'Unable to load platform administration data.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (isSuperAdmin) void loadAdminState();
  }, [isSuperAdmin, loadAdminState]);

  useEffect(() => {
    const sections = NAV_ITEMS.map(({ id }) => document.getElementById(id)).filter((section): section is HTMLElement => Boolean(section));
    if (!sections.length) return;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (visible?.target.id) setActiveSection(visible.target.id);
    }, { rootMargin: '-18% 0px -68% 0px', threshold: [0, 0.2, 0.5, 1] });
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, []);

  const filteredWorkspaces = useMemo(() => {
    const needle = workspaceSearch.trim().toLowerCase();
    if (!needle) return fsWorkspaces;
    return fsWorkspaces.filter((workspace) =>
      `${workspace.name} ${workspace.id} ${workspace.environmentMode} ${workspace.status}`.toLowerCase().includes(needle)
    );
  }, [fsWorkspaces, workspaceSearch]);

  const activeWorkspaceCount = fsWorkspaces.filter((workspace) => workspace.status === 'active').length;
  const suspendedWorkspaceCount = fsWorkspaces.length - activeWorkspaceCount;
  const adminName = user?.displayName?.trim() || user?.email || 'Platform administrator';
  const adminInitial = adminName.charAt(0).toUpperCase();

  if (!isSuperAdmin) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f4f6f3] p-6 dark:bg-[#090d0b]">
        <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xl shadow-slate-900/5 dark:border-white/10 dark:bg-[#111a15]">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-rose-50 text-rose-700 dark:bg-rose-400/10 dark:text-rose-300"><Shield className="h-6 w-6" /></span>
          <h1 className="mt-5 text-xl font-semibold tracking-tight">Administrator access required</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-400">Platform administration is limited to verified Konnector administrators.</p>
          <button type="button" onClick={() => void logout()} className="mt-6 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 dark:bg-lime-300 dark:text-slate-950 dark:hover:bg-lime-200"><LogOut className="h-4 w-4" /> Sign out</button>
        </section>
      </main>
    );
  }

  const handleSaveFlags = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingFlags(true);
    setStatusMsg(null);
    setError(null);
    try {
      await apiFetch('/api/admin/flags', { method: 'POST', body: JSON.stringify(flags) });
      setStatusMsg('Platform settings were updated.');
      await loadAdminState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save platform settings.');
    } finally {
      setSavingFlags(false);
    }
  };

  const handleWorkspaceStatus = async (workspaceId: string, status: 'active' | 'suspended') => {
    setWorkspaceAction(workspaceId);
    setError(null);
    setStatusMsg(null);
    try {
      await updateDoc(doc(db, 'workspaces', workspaceId), { status, updatedAt: serverTimestamp() });
      setStatusMsg(`Workspace ${status === 'active' ? 'activated' : 'suspended'}.`);
      await loadAdminState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update workspace status.');
    } finally {
      setWorkspaceAction(null);
    }
  };

  const handleSeedPricing = async () => {
    setSavingPricing(true);
    setError(null);
    setStatusMsg(null);
    try {
      for (const row of DEFAULT_PRICING_MATRIX) {
        await setDoc(doc(db, 'provider_pricing', row.id), { ...row, updatedAt: serverTimestamp() });
      }
      setStatusMsg('Default provider pricing was synced to Firestore.');
      await loadAdminState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sync provider pricing.');
    } finally {
      setSavingPricing(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f4f6f3] text-slate-900 dark:bg-[#090d0b] dark:text-slate-100">
      <div className="flex min-h-screen">
        <aside className="hidden w-[258px] shrink-0 flex-col border-r border-white/5 bg-[#0d1713] text-white lg:flex">
          <a href="#overview" className="flex items-center gap-3 px-6 py-6" aria-label="Konnector admin home">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-lime-300 text-slate-950"><Zap className="h-5 w-5 fill-current" /></span>
            <span>
              <span className="block font-display text-lg font-bold tracking-tight">Konnector</span>
              <span className="mt-0.5 block text-[10px] font-semibold uppercase tracking-[0.2em] text-lime-300">Admin console</span>
            </span>
          </a>

          <div className="mx-4 mb-5 rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-emerald-200"><ShieldCheck className="h-4 w-4" /> Restricted access</div>
            <p className="mt-1.5 text-xs leading-5 text-slate-400">Platform controls for authorized administrators.</p>
          </div>

          <nav className="flex-1 px-3" aria-label="Admin sections">
            <p className="px-3 pb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">Platform</p>
            <div className="space-y-1">
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
                <a
                  key={id}
                  href={`#${id}`}
                  onClick={() => setActiveSection(id)}
                  className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${activeSection === id
                    ? 'bg-lime-300 text-slate-950 shadow-lg shadow-lime-950/20'
                    : 'text-slate-300 hover:bg-white/[0.07] hover:text-white'}`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {label}
                  {activeSection === id && <ChevronRight className="ml-auto h-4 w-4" />}
                </a>
              ))}
            </div>
          </nav>

          <div className="m-4 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold"><Activity className="h-4 w-4 text-lime-300" /> Admin workspace</div>
            <p className="mt-2 text-[11px] leading-5 text-slate-400">Use the test lab for internal Meta assets. External customer onboarding remains controlled separately.</p>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/85 px-4 py-3 backdrop-blur-xl dark:border-white/10 dark:bg-[#0b110e]/90 sm:px-7 lg:px-10">
            <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4">
              <div className="flex items-center gap-3 lg:hidden">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-lime-300 text-slate-950"><Zap className="h-4 w-4 fill-current" /></span>
                <div className="leading-tight"><p className="font-display text-sm font-bold">Konnector</p><p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Admin console</p></div>
              </div>
              <div className="hidden text-xs text-slate-500 dark:text-slate-400 lg:block"><span>Platform</span><span className="mx-2 text-slate-300 dark:text-slate-700">/</span><span className="font-semibold text-slate-800 dark:text-slate-200">Administration</span></div>
              <div className="ml-auto flex items-center gap-2.5">
                <BakayiseAccountMenu user={user} centralUser={centralUser} subtitle="Konnector admin" />
                <span className="hidden h-9 w-9 place-items-center rounded-full bg-lime-100 text-sm font-bold text-emerald-900 dark:bg-lime-300/15 dark:text-lime-200 sm:grid">{adminInitial}</span>
                <div className="hidden max-w-[190px] sm:block">
                  <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-200">{adminName}</p>
                  <p className="text-[10px] text-slate-500">Platform administrator</p>
                </div>
                <button type="button" onClick={() => void logout()} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5" aria-label="Sign out"><LogOut className="h-3.5 w-3.5" /><span className="hidden sm:inline">Sign out</span></button>
              </div>
            </div>
            <nav className="mx-auto mt-3 flex max-w-[1440px] gap-1 overflow-x-auto pb-0.5 lg:hidden" aria-label="Admin sections">
              {NAV_ITEMS.map(({ id, label }) => <a key={id} href={`#${id}`} onClick={() => setActiveSection(id)} className={`shrink-0 rounded-lg px-3 py-2 text-xs font-semibold ${activeSection === id ? 'bg-lime-100 text-emerald-900 dark:bg-lime-300/10 dark:text-lime-200' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/5'}`}>{label}</a>)}
            </nav>
          </header>

          <main className="mx-auto max-w-[1440px] space-y-9 px-4 py-6 sm:px-7 sm:py-8 lg:px-10 lg:py-10">
            <section id="overview" className="scroll-mt-28">
              <div className="relative overflow-hidden rounded-[28px] bg-[#111d17] px-6 py-7 text-white shadow-xl shadow-emerald-950/10 sm:px-9 sm:py-9">
                <div className="pointer-events-none absolute -right-16 -top-32 h-80 w-80 rounded-full border border-lime-300/10" />
                <div className="pointer-events-none absolute -right-4 -top-20 h-56 w-56 rounded-full border border-lime-300/10" />
                <div className="relative flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
                  <div className="max-w-2xl">
                    <div className="inline-flex items-center gap-2 rounded-full border border-lime-200/20 bg-lime-200/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-lime-200"><ShieldCheck className="h-3.5 w-3.5" /> Platform operations</div>
                    <h1 className="mt-4 font-display text-3xl font-bold tracking-tight sm:text-4xl">Admin overview</h1>
                    <p className="mt-2 max-w-xl text-sm leading-6 text-slate-300">A clear view of workspaces, WhatsApp test assets, and platform controls.</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <a href="https://konnector.bakayise.com" target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-white/10"><ExternalLink className="h-3.5 w-3.5" /> Open Konnector</a>
                    <button type="button" onClick={() => void loadAdminState()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl bg-lime-300 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-lime-200 disabled:cursor-wait disabled:opacity-70"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh data</button>
                  </div>
                </div>
              </div>

              {statusMsg && <div role="status" className="mt-4 flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-200"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-emerald-200 text-emerald-900 dark:bg-emerald-300/20 dark:text-emerald-200"><Check className="h-3 w-3" /></span>{statusMsg}</div>}
              {error && <div role="alert" className="mt-4 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200"><XCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}

              <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <AdminStatCard label="Workspaces" value={loading && !fsWorkspaces.length ? '—' : fsWorkspaces.length} detail={`${suspendedWorkspaceCount} pending or inactive`} icon={Building2} tone="lime" />
                <AdminStatCard label="Active workspaces" value={loading && !fsWorkspaces.length ? '—' : activeWorkspaceCount} detail="Currently enabled for platform use" icon={Users} tone="blue" />
                <AdminStatCard label="API keys" value={serverData?.totalApiKeys ?? '—'} detail="Count reported by the admin API" icon={Shield} tone="violet" />
                <AdminStatCard label="Integrations" value={serverData?.integrations.length ?? '—'} detail="Connected provider records" icon={Activity} tone="amber" />
              </div>
            </section>

            <section id="meta-test" className="scroll-mt-28">
              <SectionHeading eyebrow="Internal testing" title="WhatsApp test lab" description="Check the server-side Meta connection, confirm test assets, and sync templates without exposing platform credentials." icon={Wifi} />
              <MetaTestDiagnostics />
              <MetaReviewWorkspaceAccess />
            </section>

            <section id="workspaces" className="scroll-mt-28">
              <SectionHeading eyebrow="Tenant governance" title="Workspaces" description="Review workspace status and take the available activation or suspension action." icon={Building2} />
              <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm shadow-slate-900/[0.025] dark:border-white/10 dark:bg-[#111a15]">
                <div className="flex flex-col gap-4 border-b border-slate-100 px-5 py-4 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  <div>
                    <h3 className="text-sm font-semibold">Registered workspaces</h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Up to 50 workspaces returned · {serverData?.totalApiKeys ?? 0} API keys reported</p>
                  </div>
                  <label className="relative block w-full sm:max-w-xs">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input value={workspaceSearch} onChange={(event) => setWorkspaceSearch(event.target.value)} placeholder="Find a workspace" className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-xs outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 dark:border-white/10 dark:bg-[#0b110e] dark:focus:bg-[#0b110e]" />
                  </label>
                </div>
                {loading && fsWorkspaces.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 px-6 py-14 text-sm text-slate-500"><RefreshCw className="h-4 w-4 animate-spin" /> Loading workspaces…</div>
                ) : filteredWorkspaces.length === 0 ? (
                  <div className="px-6 py-14 text-center"><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-500 dark:bg-white/5"><Search className="h-5 w-5" /></span><p className="mt-3 text-sm font-semibold">No matching workspaces</p><p className="mt-1 text-xs text-slate-500">Try a different name, ID, mode, or status.</p></div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left">
                      <thead className="bg-slate-50/80 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500 dark:bg-white/[0.025] dark:text-slate-400">
                        <tr><th className="px-6 py-3.5">Workspace</th><th className="px-4 py-3.5">Environment</th><th className="px-4 py-3.5">Currency</th><th className="px-4 py-3.5">Status</th><th className="px-6 py-3.5 text-right">Action</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                        {filteredWorkspaces.map((workspace) => (
                          <tr key={workspace.id} className="transition hover:bg-slate-50/70 dark:hover:bg-white/[0.025]">
                            <td className="px-6 py-4"><p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{workspace.name}</p><p className="mt-1 font-mono text-[10px] text-slate-500">{workspace.id}</p></td>
                            <td className="px-4 py-4"><span className="rounded-lg bg-slate-100 px-2 py-1 font-mono text-[10px] text-slate-700 dark:bg-white/5 dark:text-slate-300">{workspace.environmentMode || '—'}</span></td>
                            <td className="px-4 py-4 text-xs font-medium text-slate-600 dark:text-slate-300">{workspace.currency || '—'}</td>
                            <td className="px-4 py-4"><StatusPill status={workspace.status || 'unknown'} /></td>
                            <td className="px-6 py-4 text-right">
                              {workspace.status !== 'active' ? (
                                <button type="button" disabled={workspaceAction === workspace.id} onClick={() => void handleWorkspaceStatus(workspace.id, 'active')} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-300 dark:hover:bg-emerald-400/15">{workspaceAction === workspace.id ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Activate</button>
                              ) : (
                                <button type="button" disabled={workspaceAction === workspace.id} onClick={() => void handleWorkspaceStatus(workspace.id, 'suspended')} className="rounded-lg border border-slate-200 px-3 py-2 text-[11px] font-bold text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50 dark:border-white/10 dark:text-slate-300 dark:hover:border-rose-400/20 dark:hover:bg-rose-400/10 dark:hover:text-rose-300">Suspend</button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-5 py-3 text-[11px] text-slate-500 dark:border-white/10 dark:bg-white/[0.02] dark:text-slate-400"><span>{filteredWorkspaces.length} shown</span><span>{activeWorkspaceCount} active · {suspendedWorkspaceCount} pending or inactive</span></div>
              </div>
            </section>

            <section id="platform-settings" className="scroll-mt-28">
              <SectionHeading eyebrow="Configuration" title="Platform settings" description="Manage feature availability and the Meta Graph API version used by platform services." icon={SlidersHorizontal} />
              <form onSubmit={handleSaveFlags} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-900/[0.025] dark:border-white/10 dark:bg-[#111a15] sm:p-6">
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  <div className="flex items-start gap-3 rounded-xl border border-slate-200 p-4 dark:border-white/10">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-300/10 dark:text-amber-300"><Wifi className="h-4 w-4" /></span>
                    <div><p className="text-xs font-semibold">Embedded Signup</p><p className="mt-1 text-[11px] leading-5 text-slate-500">Disabled while Meta approval is pending.</p><span className="mt-2 inline-flex rounded-full bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-800 dark:bg-amber-300/10 dark:text-amber-300">Approval required</span></div>
                  </div>
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 transition hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20">
                    <input type="checkbox" checked={flags.billingEnabled} onChange={(event) => setFlags({ ...flags, billingEnabled: event.target.checked })} className="mt-1 h-4 w-4 accent-lime-500" />
                    <span><span className="block text-xs font-semibold">Commercial billing</span><span className="mt-1 block text-[11px] leading-5 text-slate-500">Enable platform billing features.</span></span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 transition hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20">
                    <input type="checkbox" checked={flags.aiAgentsEnabled} onChange={(event) => setFlags({ ...flags, aiAgentsEnabled: event.target.checked })} className="mt-1 h-4 w-4 accent-lime-500" />
                    <span><span className="block text-xs font-semibold">AI agents</span><span className="mt-1 block text-[11px] leading-5 text-slate-500">Enable the optional AI agents module.</span></span>
                  </label>
                  <label className="rounded-xl border border-slate-200 p-4 dark:border-white/10">
                    <span className="block text-xs font-semibold">Meta Graph API version</span>
                    <input type="text" value={flags.metaGraphApiVersion} onChange={(event) => setFlags({ ...flags, metaGraphApiVersion: event.target.value })} className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 dark:border-white/10 dark:bg-[#0b110e]" />
                  </label>
                </div>
                <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-[11px] text-slate-500">Changes are sent to the protected platform admin API.</p>
                  <button type="submit" disabled={savingFlags} className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-slate-700 disabled:cursor-wait disabled:opacity-60 dark:bg-lime-300 dark:text-slate-950 dark:hover:bg-lime-200">{savingFlags ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Save platform settings</button>
                </div>
              </form>
            </section>

            <section id="embedded-signup" className="scroll-mt-28">
              <SectionHeading eyebrow="Meta connection lifecycle" title="Embedded Signup" description="Review server readiness, control internal test access, and inspect sanitized signup session stages. Production onboarding stays gated." icon={Wifi} />
              <MetaEmbeddedSignupAdmin workspaces={fsWorkspaces} />
            </section>

            <section id="pricing" className="scroll-mt-28 pb-8">
              <SectionHeading eyebrow="Commercial configuration" title="Provider pricing" description="Sync the default USD/ZAR provider rate card to Firestore when you are ready to seed or refresh it." icon={CircleDollarSign} />
              <div className="flex flex-col gap-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-900/[0.025] dark:border-white/10 dark:bg-[#111a15] sm:flex-row sm:items-center sm:justify-between sm:p-6">
                <div className="flex items-start gap-4">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-700 dark:bg-violet-300/10 dark:text-violet-300"><CircleDollarSign className="h-5 w-5" /></span>
                  <div><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold">Provider pricing matrix</h3><span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-600 dark:bg-white/5 dark:text-slate-300">{pricing.length} rules</span></div><p className="mt-1.5 max-w-xl text-xs leading-5 text-slate-500">Persist the default configurable USD/ZAR rate card to the platform database.</p></div>
                </div>
                <button type="button" onClick={() => void handleSeedPricing()} disabled={savingPricing} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5">{savingPricing ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <ArrowUpRight className="h-3.5 w-3.5" />} Sync default pricing</button>
              </div>
            </section>
            <footer className="flex flex-col gap-2 border-t border-slate-200/80 pt-5 text-[11px] text-slate-500 dark:border-white/10 dark:text-slate-500 sm:flex-row sm:items-center sm:justify-between"><span>Konnector platform administration · restricted workspace</span><a href="https://bakayise.com" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-semibold hover:text-slate-800 dark:hover:text-slate-300">Bakayise <ExternalLink className="h-3 w-3" /></a></footer>
          </main>
        </div>
      </div>
    </div>
  );
}
