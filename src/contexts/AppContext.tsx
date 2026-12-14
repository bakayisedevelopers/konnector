import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { auth } from '../lib/firebase.ts';
import { autoConnectBakayiseIdentity, signOutBakayiseIdentity } from '../lib/bakayiseBroker.ts';
import {
  createWorkspaceWithDefaults,
  ensureUserProfile,
  fetchUserWorkspaces,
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
  activeWorkspace: Workspace | null;
  activeRole: WorkspaceRole | null;
  bundle: WorkspaceDataBundle;
  loadingBundle: boolean;
  runtimeConfig: PublicRuntimeConfig;
  setActiveWorkspaceId: (id: string) => void;
  refreshWorkspaces: () => Promise<void>;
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
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [rolesByWorkspace, setRolesByWorkspace] = useState<Record<string, WorkspaceRole>>({});
  const [activeWorkspaceId, setActiveWorkspaceIdState] = useState<string | null>(() => {
    return typeof window !== 'undefined' ? window.localStorage.getItem('konnector_active_ws') : null;
  });
  const [bundle, setBundle] = useState<WorkspaceDataBundle>(EMPTY_BUNDLE);
  const [loadingBundle, setLoadingBundle] = useState(false);
  const [runtimeConfig, setRuntimeConfig] = useState<PublicRuntimeConfig>(DEFAULT_RUNTIME);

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
      setRolesByWorkspace({});
      return;
    }
    const { workspaces: list, rolesByWorkspace: roles } = await fetchUserWorkspaces(auth.currentUser.uid);
    setWorkspaces(list);
    setRolesByWorkspace(roles);
    setActiveWorkspaceIdState((prev) => {
      if (prev && list.some((w) => w.id === prev)) return prev;
      return list[0]?.id || null;
    });
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        autoConnectBakayiseIdentity({ user: nextUser });
        const tokenResult = await nextUser.getIdTokenResult().catch(() => null);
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
        setRolesByWorkspace({});
        setBundle(EMPTY_BUNDLE);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [refreshWorkspaces]);

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;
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
        activeWorkspace,
        activeRole,
        bundle,
        loadingBundle,
        runtimeConfig,
        setActiveWorkspaceId,
        refreshWorkspaces,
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
