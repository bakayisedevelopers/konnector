import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, onIdTokenChanged, signOut, type User } from 'firebase/auth';
import { auth } from '../lib/firebase.ts';
import {
  autoConnectBakayiseIdentity,
  beginBakayiseHandoffFromCurrentCentralSession,
  getBakayiseCentralAuth,
  shouldAutoResumeBakayiseSession,
  signOutBakayiseIdentity,
} from '../lib/bakayiseBroker.ts';
import { clearRememberedWorkspaceDeepLink, clearWorkspaceDeepLink, rememberWorkspaceDeepLink, resolveWorkspaceSelection, WORKSPACE_QUERY_PARAM } from '../lib/workspaceSelection.ts';
import {
  createWorkspaceWithDefaults,
  ensureUserProfile,
  fetchUserWorkspaces,
  findVerifiedInternalMetaWorkspaces,
  loadWorkspaceBundle,
} from '../lib/firestoreService.ts';
import type {
  AiAgentConfig,
  ApiKeyMeta,
  AuditLog,
  AutomationRule,
  Contact,
  Conversation,
  Integration,
  MessageTemplate,
  PublicRuntimeConfig,
  UsageRecord,
  WebhookDelivery,
  WebhookEndpoint,
  Workspace,
  WorkspaceMember,
  WorkspaceRole,
} from '../shared/types.ts';

export interface WorkspaceDataBundle {
  members: WorkspaceMember[];
  integrations: Integration[];
  contacts: Contact[];
  conversations: Conversation[];
  templates: MessageTemplate[];
  apiKeys: ApiKeyMeta[];
  webhooks: WebhookEndpoint[];
  webhookDeliveries: WebhookDelivery[];
  usageRecords: UsageRecord[];
  auditLogs: AuditLog[];
  automations: AutomationRule[];
  aiAgents: AiAgentConfig[];
}

interface AppContextValue {
  authReady: boolean;
  user: User | null;
  isSuperAdmin: boolean;
  workspaces: Workspace[];
  workspaceLinkRequestId: string | null;
  workspaceLinkRequestStatus: 'checking' | 'unavailable' | 'error' | null;
  verifiedInternalMetaWorkspaces: Workspace[];
  activeWorkspace: Workspace | null;
  activeRole: WorkspaceRole | null;
  bundle: WorkspaceDataBundle;
  loadingBundle: boolean;
  runtimeConfig: PublicRuntimeConfig;
  setActiveWorkspaceId: (id: string) => void;
  refreshWorkspaces: () => Promise<void>;
  dismissWorkspaceLinkRequest: () => void;
  refreshBundle: () => Promise<void>;
  createWorkspace: (params: Parameters<typeof createWorkspaceWithDefaults>[0]) => Promise<Workspace>;
  logout: () => Promise<void>;
  apiFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
}

const EMPTY_BUNDLE: WorkspaceDataBundle = {
  members: [],
  integrations: [],
  contacts: [],
  conversations: [],
  templates: [],
  apiKeys: [],
  webhooks: [],
  webhookDeliveries: [],
  usageRecords: [],
  auditLogs: [],
  automations: [],
  aiAgents: [],
};

const DEFAULT_RUNTIME: PublicRuntimeConfig = {
  apiBaseUrl: 'https://api.konnector.example/v1',
  metaGraphApiVersion: 'v22.0',
  embeddedSignupEnabled: false,
  billingEnabled: false,
  aiAgentsEnabled: false,
  metaAppIdConfigured: false,
  embeddedSignupConfigIdConfigured: false,
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [centralUser, setCentralUser] = useState<User | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [verifiedInternalMetaWorkspaces, setVerifiedInternalMetaWorkspaces] = useState<Workspace[]>([]);
  const [rolesByWorkspace, setRolesByWorkspace] = useState<Record<string, WorkspaceRole>>({});
  const [activeWorkspaceId, setActiveWorkspaceIdState] = useState<string | null>(() => {
    return typeof window !== 'undefined' ? window.localStorage.getItem('konnector_active_ws') : null;
  });
  const [workspaceLinkRequestId, setWorkspaceLinkRequestId] = useState<string | null>(() => (
    typeof window !== 'undefined' ? rememberWorkspaceDeepLink(window.location.href) : null
  ));
  const pendingWorkspaceDeepLink = useRef<string | null>(workspaceLinkRequestId);
  const [workspaceLinkRequestStatus, setWorkspaceLinkRequestStatus] = useState<'checking' | 'unavailable' | 'error' | null>(
    workspaceLinkRequestId ? 'checking' : null,
  );
  const [bundle, setBundle] = useState<WorkspaceDataBundle>(EMPTY_BUNDLE);
  const [loadingBundle, setLoadingBundle] = useState(false);
  const [runtimeConfig, setRuntimeConfig] = useState<PublicRuntimeConfig>(DEFAULT_RUNTIME);

  useEffect(() => {
    const centralAuth = getBakayiseCentralAuth();
    if (!centralAuth) return undefined;
    return onAuthStateChanged(centralAuth, setCentralUser, () => setCentralUser(null));
  }, []);

  useEffect(() => {
    fetch('/api/config/public')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setRuntimeConfig(data);
      })
      .catch(() => {});
  }, []);

  const apiFetch = useCallback(async <T = unknown>(path: string, init?: RequestInit): Promise<T> => {
    const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
    const headers = new Headers(init?.headers || {});
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (init?.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await fetch(path, { ...init, headers });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error?.message || `Request failed with HTTP ${res.status}`);
    }
    return json as T;
  }, []);

  const refreshWorkspaces = useCallback(async () => {
    if (!auth.currentUser) {
      setWorkspaces([]);
      setVerifiedInternalMetaWorkspaces([]);
      setRolesByWorkspace({});
      return;
    }
    const requestedWorkspaceId = pendingWorkspaceDeepLink.current;
    if (requestedWorkspaceId) setWorkspaceLinkRequestStatus('checking');
    let list: Workspace[];
    let roles: Record<string, WorkspaceRole>;
    try {
      const fetched = await fetchUserWorkspaces(auth.currentUser.uid);
      list = fetched.workspaces;
      roles = fetched.rolesByWorkspace;
    } catch (error) {
      if (requestedWorkspaceId) setWorkspaceLinkRequestStatus('error');
      throw error;
    }
    const verifiedInternalWorkspaces = await findVerifiedInternalMetaWorkspaces(list);
    setWorkspaces(list);
    setVerifiedInternalMetaWorkspaces(verifiedInternalWorkspaces);
    setRolesByWorkspace(roles);
    const savedWorkspaceId = typeof window !== 'undefined' ? window.localStorage.getItem('konnector_active_ws') : null;
    const selection = resolveWorkspaceSelection(requestedWorkspaceId, savedWorkspaceId, list.map((workspace) => workspace.id));
    if (selection.requestStatus === 'unavailable') {
      setWorkspaceLinkRequestStatus('unavailable');
      setActiveWorkspaceIdState(null);
      setBundle(EMPTY_BUNDLE);
      return;
    }
    const nextWorkspaceId = selection.workspaceId;
    setActiveWorkspaceIdState(nextWorkspaceId);
    if (typeof window !== 'undefined') {
      if (nextWorkspaceId) window.localStorage.setItem('konnector_active_ws', nextWorkspaceId);
      else window.localStorage.removeItem('konnector_active_ws');
      if (selection.requestStatus === 'authorized' && requestedWorkspaceId) {
        pendingWorkspaceDeepLink.current = null;
        setWorkspaceLinkRequestId(null);
        setWorkspaceLinkRequestStatus(null);
        clearRememberedWorkspaceDeepLink();
        window.history.replaceState(window.history.state, '', clearWorkspaceDeepLink(window.location.href));
      }
    }
  }, []);

  useEffect(() => {
    const unsub = onIdTokenChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        const tokenResult = await nextUser.getIdTokenResult().catch(() => null);
        if (typeof tokenResult?.claims.bakayiseUid === 'string') {
          void autoConnectBakayiseIdentity({ user: nextUser });
        }
        const sharedDisplayName = typeof tokenResult?.claims.bakayiseDisplayName === 'string'
          ? tokenResult.claims.bakayiseDisplayName
          : '';
        const sharedEmail = typeof tokenResult?.claims.bakayiseEmail === 'string'
          ? tokenResult.claims.bakayiseEmail
          : '';
        if (nextUser.emailVerified || sharedEmail) {
          await ensureUserProfile({
            uid: nextUser.uid,
            displayName: nextUser.displayName || sharedDisplayName || nextUser.email || sharedEmail || 'Konnector User',
            email: nextUser.email || sharedEmail || '',
          }).catch(() => {});
        }
        await refreshWorkspaces().catch(() => {});
      } else {
        setWorkspaces([]);
        setVerifiedInternalMetaWorkspaces([]);
        setRolesByWorkspace({});
        setBundle(EMPTY_BUNDLE);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [refreshWorkspaces]);

  const centralResumeAttempted = useRef('');
  useEffect(() => {
    if (!authReady || user || !centralUser || !shouldAutoResumeBakayiseSession()) return;
    const pathname = typeof window === 'undefined' ? '' : window.location.pathname;
    if (pathname === '/auth/bakayise/callback' || pathname === '/auth/bakayise/migration-callback') return;
    if (centralResumeAttempted.current === centralUser.uid) return;
    centralResumeAttempted.current = centralUser.uid;
    void beginBakayiseHandoffFromCurrentCentralSession().catch(() => {});
  }, [authReady, user, centralUser]);

  const explicitWorkspaceBlocked = Boolean(pendingWorkspaceDeepLink.current && workspaceLinkRequestStatus);
  const activeWorkspace = explicitWorkspaceBlocked
    ? null
    : workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;
  const activeRole = activeWorkspace ? rolesByWorkspace[activeWorkspace.id] || null : null;
  const isSuperAdmin = Boolean(
    user?.emailVerified && ['developer.obie@gmail.com', 'bakayise.developers@gmail.com'].includes(user.email?.trim().toLowerCase() || '')
  );

  const refreshBundle = useCallback(async () => {
    if (!auth.currentUser || !activeWorkspace) {
      setBundle(EMPTY_BUNDLE);
      return;
    }
    setLoadingBundle(true);
    try {
      const data = await loadWorkspaceBundle(activeWorkspace.id);
      setBundle(data);
      // Sync metadata with server vault so external REST API & Meta webhooks recognize workspace
      if (auth.currentUser.emailVerified) {
        apiFetch('/api/workspace/sync', {
          method: 'POST',
          body: JSON.stringify({
            workspace: {
              id: activeWorkspace.id,
              name: activeWorkspace.name,
              slug: activeWorkspace.slug,
              ownerId: activeWorkspace.ownerId,
              currency: activeWorkspace.currency,
              environmentMode: activeWorkspace.environmentMode,
              status: activeWorkspace.status,
            },
            role: activeRole || 'Viewer',
            templates: data.templates.map((t) => ({
              id: t.id,
              name: t.name,
              category: t.category,
              language: t.language,
              bodyText: t.bodyText,
              status: t.status,
            })),
          }),
        }).catch(() => {});
      }
    } finally {
      setLoadingBundle(false);
    }
  }, [activeWorkspace, activeRole, apiFetch]);

  useEffect(() => {
    if (authReady && user && activeWorkspace) {
      refreshBundle();
    }
  }, [authReady, user, activeWorkspace?.id, refreshBundle]);

  const setActiveWorkspaceId = (id: string) => {
    setActiveWorkspaceIdState(id);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('konnector_active_ws', id);
    }
  };

  const dismissWorkspaceLinkRequest = () => {
    pendingWorkspaceDeepLink.current = null;
    setWorkspaceLinkRequestId(null);
    setWorkspaceLinkRequestStatus(null);
    clearRememberedWorkspaceDeepLink();
    if (typeof window !== 'undefined' && new URL(window.location.href).searchParams.has(WORKSPACE_QUERY_PARAM)) {
      window.history.replaceState(window.history.state, '', clearWorkspaceDeepLink(window.location.href));
    }
    const savedWorkspaceId = typeof window !== 'undefined' ? window.localStorage.getItem('konnector_active_ws') : null;
    const nextWorkspaceId = resolveWorkspaceSelection(null, savedWorkspaceId, workspaces.map((workspace) => workspace.id)).workspaceId;
    if (nextWorkspaceId) setActiveWorkspaceId(nextWorkspaceId);
    else setActiveWorkspaceIdState(null);
  };

  const createWorkspace = async (params: Parameters<typeof createWorkspaceWithDefaults>[0]) => {
    const ws = await createWorkspaceWithDefaults(params);
    await refreshWorkspaces();
    setActiveWorkspaceId(ws.id);
    return ws;
  };

  const logout = async () => {
    await Promise.all([signOut(auth), signOutBakayiseIdentity()]);
  };

  return (
    <AppContext.Provider
      value={{
        authReady,
        user,
        isSuperAdmin,
        workspaces,
        workspaceLinkRequestId,
        workspaceLinkRequestStatus,
        verifiedInternalMetaWorkspaces,
        activeWorkspace,
        activeRole,
        bundle,
        loadingBundle,
        runtimeConfig,
        setActiveWorkspaceId,
        refreshWorkspaces,
        dismissWorkspaceLinkRequest,
        refreshBundle,
        createWorkspace,
        logout,
        apiFetch,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
