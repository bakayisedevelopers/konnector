import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Building2,
  Bot,
  ChevronLeft,
  ChevronRight,
  Contact2,
  CreditCard,
  FileText,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plug,
  Shield,
  Sun,
  UserRound,
  Webhook,
  X,
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useApp } from '../../contexts/AppContext.tsx';
import { isInternalMetaTestWorkspace } from '../../lib/internalMetaWorkspace.ts';
import { useTheme } from '../../contexts/ThemeContext.tsx';
import { db } from '../../lib/firebase.ts';
import { canManageWorkspaceSettings } from '../../shared/constants.ts';
import { BrandMark } from '../BrandMark.tsx';
import { BakayiseAccountMenu } from '../BakayiseAccountMenu.tsx';
import { ApiKeysView } from './ApiKeysView.tsx';
import { AutomationsAndAiView } from './AutomationsAndAiView.tsx';
import { BillingView } from './BillingView.tsx';
import { ContactsView } from './ContactsView.tsx';
import { DeveloperDocsView } from './DeveloperDocsView.tsx';
import { IntegrationsView } from './IntegrationsView.tsx';
import { OverviewView } from './OverviewView.tsx';
import { SettingsView } from './SettingsView.tsx';
import { SuperAdminView } from './SuperAdminView.tsx';
import { TeamMembersView } from './TeamMembersView.tsx';
import { TemplatesView } from './TemplatesView.tsx';
import { UnifiedInboxView } from './UnifiedInboxView.tsx';
import { WebhooksView } from './WebhooksView.tsx';
import { WorkspacesView } from './WorkspacesView.tsx';
import { dashboardPath, parseDashboardRoute, type DashboardRouteTab } from '../../lib/dashboardRoutes.ts';

type NavTabId = DashboardRouteTab;

const NAV_ITEMS: { id: NavTabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'workspaces', label: 'Workspaces', icon: Building2 },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'inbox', label: 'Messages', icon: Inbox },
  { id: 'automations', label: 'Reply Automations', icon: Bot },
  { id: 'contacts', label: 'Contacts', icon: Contact2 },
  { id: 'templates', label: 'Message Templates', icon: FileText },
  { id: 'api-keys', label: 'API Keys', icon: KeyRound },
  { id: 'webhooks', label: 'Webhooks', icon: Webhook },
  { id: 'docs', label: 'Developer Documentation', icon: BookOpen },
  { id: 'billing', label: 'Billing', icon: CreditCard },
  { id: 'settings', label: 'Account', icon: UserRound },
];

export function DashboardShell({ onBackToLanding }: { onBackToLanding: () => void }) {
  const { user, centralUser, isSuperAdmin, workspaces, activeWorkspace, activeRole, setActiveWorkspaceId, logout, verifiedInternalMetaWorkspaces } = useApp();
  const { theme, toggleTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<NavTabId>(() => {
    if (typeof window === 'undefined') return 'overview';
    const route = parseDashboardRoute(window.location.pathname);
    return route?.tab || (new URLSearchParams(window.location.search).get('paystack')?.startsWith('verify') ? 'billing' : 'overview');
  });
  const [requestedWorkspaceId, setRequestedWorkspaceId] = useState<string | null>(() => (
    typeof window === 'undefined' ? null : parseDashboardRoute(window.location.pathname)?.workspaceId || null
  ));
  const [workspaceRouteError, setWorkspaceRouteError] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unreadMessages, setUnreadMessages] = useState(0);

  useEffect(() => {
    if (!activeWorkspace?.id) {
      setUnreadMessages(0);
      return undefined;
    }
    const unreadQuery = query(collection(db, 'workspaces', activeWorkspace.id, 'conversations'), where('unreadCount', '>', 0));
    return onSnapshot(unreadQuery, (snapshot) => {
      setUnreadMessages(snapshot.docs.reduce((total, item) => total + Math.max(0, Number(item.get('unreadCount') || 0)), 0));
    }, () => setUnreadMessages(0));
  }, [activeWorkspace?.id]);

  const visibleNavItems = NAV_ITEMS.filter((item) => item.id !== 'billing' || canManageWorkspaceSettings(activeRole));
  const items = isSuperAdmin
    ? [...visibleNavItems, { id: 'super-admin' as const, label: 'Super Admin Portal', icon: Shield }]
    : visibleNavItems;

  const activeLabel = activeTab === 'workspace-details' ? 'Details' : items.find((i) => i.id === activeTab)?.label || 'Overview';
  const canonicalInternalTestWorkspace = verifiedInternalMetaWorkspaces.length === 1 ? verifiedInternalMetaWorkspaces[0] : null;

  const navigateTo = useCallback((path: string) => {
    if (typeof window !== 'undefined' && `${window.location.pathname}${window.location.search}${window.location.hash}` !== path) {
      window.history.pushState({}, '', path);
    }
  }, []);

  const selectTab = (id: NavTabId) => {
    setActiveTab(id);
    setRequestedWorkspaceId(null);
    setWorkspaceRouteError(false);
    navigateTo(dashboardPath(id));
    setMobileOpen(false);
  };

  const handleLogout = async () => {
    await logout();
    if (typeof window !== 'undefined') window.history.pushState({}, '', '/');
  };

  const openWorkspaceDetails = (workspaceId: string) => {
    if (!workspaces.some((workspace) => workspace.id === workspaceId)) return;
    setActiveWorkspaceId(workspaceId);
    setRequestedWorkspaceId(workspaceId);
    setWorkspaceRouteError(false);
    setActiveTab('workspace-details');
    navigateTo(dashboardPath('workspace-details', workspaceId));
    setMobileOpen(false);
  };

  useEffect(() => {
    const syncRoute = () => {
      const route = parseDashboardRoute(window.location.pathname);
      if (!route) return;
      setActiveTab(route.tab);
      setRequestedWorkspaceId(route.workspaceId || null);
      setWorkspaceRouteError(false);
      if (route.workspaceId) {
        if (workspaces.some((workspace) => workspace.id === route.workspaceId)) setActiveWorkspaceId(route.workspaceId);
        else if (workspaces.length > 0) setWorkspaceRouteError(true);
      }
    };
    window.addEventListener('popstate', syncRoute);
    syncRoute();
    return () => window.removeEventListener('popstate', syncRoute);
  }, [workspaces, setActiveWorkspaceId]);

  return (
    <div className="h-dvh overflow-hidden bg-stone-50 dark:bg-zinc-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col border-r border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 transition-all duration-150 shrink-0 ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
        style={{ height: '100dvh' }}
      >
        <div className="h-16 shrink-0 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          {!collapsed && <button type="button" onClick={onBackToLanding} className="overflow-hidden">
            <BrandMark />
          </button>}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        {/* Workspace Switcher */}
        {!collapsed && activeWorkspace && (
          <div className="p-3 border-b border-slate-200 dark:border-slate-800">
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Workspace</label>
            <select
              value={activeWorkspace.id}
              onChange={(e) => {
                setActiveWorkspaceId(e.target.value);
                if (activeTab === 'workspace-details') openWorkspaceDetails(e.target.value);
              }}
              className="w-full px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name} ({ws.environmentMode})
                </option>
              ))}
            </select>
            <div className="text-[11px] text-slate-500 mt-1">
              Role: <span className="font-medium">{activeRole || 'Member'}</span>
            </div>
          </div>
        )}

        <nav className="flex-1 min-h-0 overflow-y-auto scrollbar-hidden p-2.5 space-y-0.5">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                title={collapsed ? item.label : undefined}
                className={`relative w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-lime-400 text-slate-950 font-semibold'
                    : 'font-medium text-slate-600 dark:text-slate-400 hover:bg-amber-50 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <span className="flex min-w-0 flex-1 items-center justify-between gap-2"><span className="truncate">{item.label}</span>{item.id === 'inbox' && unreadMessages > 0 && <span className="rounded-full bg-lime-400 px-1.5 py-0.5 text-[10px] font-bold leading-none text-slate-950">{unreadMessages > 99 ? '99+' : unreadMessages}</span>}</span>}
                {collapsed && item.id === 'inbox' && unreadMessages > 0 && <span className="absolute ml-5 -mt-5 h-2 w-2 rounded-full bg-lime-400" aria-label={`${unreadMessages} unread messages`} />}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0 p-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          {!collapsed && (
            <div className="min-w-0">
              <div className="text-xs font-medium truncate">{user?.displayName || 'Developer'}</div>
              <div className="text-[11px] text-slate-500 truncate">{user?.email}</div>
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleLogout()}
            title="Sign out"
            className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full flex flex-col border-r border-slate-200 dark:border-slate-800">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <BrandMark />
              <button type="button" onClick={() => setMobileOpen(false)} className="p-1.5">
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 min-h-0 overflow-y-auto scrollbar-hidden p-3 space-y-1">
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs ${
                      activeTab === item.id
                        ? 'bg-lime-400 text-slate-950 font-semibold'
                        : 'font-medium text-slate-600 dark:text-slate-400 hover:bg-amber-50 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="flex min-w-0 flex-1 items-center justify-between gap-2"><span>{item.label}</span>{item.id === 'inbox' && unreadMessages > 0 && <span className="rounded-full bg-lime-400 px-1.5 py-0.5 text-[10px] font-bold leading-none text-slate-950">{unreadMessages > 99 ? '99+' : unreadMessages}</span>}</span>
                  </button>
                );
              })}
            </nav>
            <div className="shrink-0 border-t border-slate-200 p-4 dark:border-slate-800">
              <div className="mb-3 min-w-0"><div className="truncate text-xs font-semibold">{user?.displayName || 'Konnector user'}</div><div className="truncate text-[11px] text-slate-500">{user?.email}</div></div>
              <button type="button" onClick={() => void handleLogout()} className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold dark:border-slate-700"><LogOut className="h-4 w-4" />Sign out</button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 h-dvh">
        <header className="h-16 shrink-0 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-800"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 truncate" aria-label="Breadcrumb">
              {activeTab === 'workspace-details' ? <>
                <button type="button" onClick={() => selectTab('workspaces')} className="hover:text-slate-900 dark:hover:text-slate-100">Workspaces</button>
                <span className="mx-2">/</span><span>{activeWorkspace?.name || 'Workspace'}</span>
                <span className="mx-2">/</span><span className="font-semibold text-slate-900 dark:text-slate-100">Details</span>
              </> : <>
                <span>{activeWorkspace?.name || 'Workspace'}</span>
                <span className="mx-2">/</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">{activeLabel}</span>
              </>}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <BakayiseAccountMenu user={user} centralUser={centralUser} subtitle={activeWorkspace?.name || 'Konnector'} />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => selectTab('docs')}
              className="hidden sm:inline-flex px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              API Docs
            </button>
          </div>
        </header>

        <main className={`flex-1 min-h-0 w-full mx-auto max-w-7xl overflow-hidden ${activeTab === 'templates' || activeTab === 'inbox' ? 'p-3 sm:p-5' : 'p-6 sm:p-8'}`}>
          <div className={`h-full min-h-0 ${activeTab === 'templates' || activeTab === 'inbox' ? 'flex flex-col' : 'overflow-y-auto scrollbar-hidden'}`}>
          {isInternalMetaTestWorkspace(activeWorkspace) && verifiedInternalMetaWorkspaces.length > 1 && (
            <div role="status" className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900 dark:border-amber-300/15 dark:bg-amber-300/10 dark:text-amber-100">
              Multiple review workspaces contain a server-verified internal Meta connection. Messaging stays bound to the Admin Test Lab’s canonical workspace; ask a platform administrator to reconcile duplicate records before sending.
            </div>
          )}
          {canonicalInternalTestWorkspace && activeWorkspace?.id !== canonicalInternalTestWorkspace.id && (
            <div role="status" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs leading-5 text-sky-950 dark:border-sky-300/15 dark:bg-sky-300/10 dark:text-sky-100">
              <span>The verified internal Meta test integration and its templates are stored in {canonicalInternalTestWorkspace.name}. The active workspace does not contain that integration.</span>
              <button type="button" onClick={() => setActiveWorkspaceId(canonicalInternalTestWorkspace.id)} className="font-semibold underline">Open canonical workspace</button>
            </div>
          )}
          <div className={activeTab === 'templates' || activeTab === 'inbox' ? 'min-h-0 flex-1' : ''}>
          {activeTab === 'overview' && <OverviewView onNavigate={(t) => selectTab(t as NavTabId)} />}
          {activeTab === 'workspaces' && <WorkspacesView onOpenDetails={openWorkspaceDetails} />}
          {activeTab === 'integrations' && <IntegrationsView onOpenDocs={() => selectTab('docs')} />}
          {activeTab === 'inbox' && <UnifiedInboxView onOpenContacts={() => selectTab('contacts')} />}
          {activeTab === 'automations' && <AutomationsAndAiView section="automations" />}
          {activeTab === 'contacts' && <ContactsView />}
          {activeTab === 'templates' && <TemplatesView />}
          {activeTab === 'api-keys' && <ApiKeysView />}
          {activeTab === 'webhooks' && <WebhooksView />}
          {activeTab === 'docs' && <DeveloperDocsView />}
          {activeTab === 'workspace-details' && (workspaceRouteError || (requestedWorkspaceId && activeWorkspace?.id !== requestedWorkspaceId)
            ? <div role="alert" className="mx-auto mt-8 max-w-xl rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">This workspace is not available to your Konnector account. Access has not been changed.</div>
            : <TeamMembersView />)}
          {activeTab === 'billing' && <BillingView />}
          {activeTab === 'settings' && <SettingsView />}
          {activeTab === 'super-admin' && <SuperAdminView />}
          </div>
          </div>
        </main>
      </div>
    </div>
  );
}
