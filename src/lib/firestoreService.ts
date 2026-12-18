import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
  onSnapshot,
} from 'firebase/firestore';
import { BLUEPRINT_LIMITS } from '../shared/constants.ts';
import type {
  AiAgentConfig,
  ApiKeyMeta,
  AuditLog,
  AutomationRule,
  Contact,
  Conversation,
  CurrencyCode,
  EnvironmentMode,
  Integration,
  InternalNote,
  Message,
  MessageTemplate,
  PlatformConfig,
  ProviderPricing,
  UsageRecord,
  WebhookDelivery,
  WebhookEndpoint,
  Workspace,
  WorkspaceMember,
  WorkspaceRole,
} from '../shared/types.ts';
import { auth, db, handleFirestoreError, OperationType } from './firebase.ts';
import { isVerifiedInternalMetaIntegration } from './internalMetaWorkspace.ts';
import { workspaceIdsForAuthenticatedUser } from './workspaceSelection.ts';

export function makeSafeId(prefix: string): string {
  const random = crypto.randomUUID().replace(/-/g, '').slice(0, 14);
  return `${prefix}_${random}`;
}

export function slugify(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || 'workspace';
}

export async function ensureUserProfile(params: {
  uid: string;
  displayName: string;
  email: string;
}): Promise<void> {
  const userRef = doc(db, 'users', params.uid);
  const privateRef = doc(db, 'users', params.uid, 'private', 'profile');
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: params.uid,
        displayName: params.displayName.slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX) || 'Konnector User',
        themePreference: 'system',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const privSnap = await getDoc(privateRef);
    if (!privSnap.exists()) {
      await setDoc(privateRef, {
        uid: params.uid,
        email: params.email.slice(0, 254),
        popiaConsentAt: serverTimestamp(),
        dataRetentionDays: 365,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }
}

export async function fetchUserWorkspaces(uid: string): Promise<{
  workspaces: Workspace[];
  rolesByWorkspace: Record<string, WorkspaceRole>;
}> {
  const rolesByWorkspace: Record<string, WorkspaceRole> = {};
  const workspaceMap = new Map<string, Workspace>();

  try {
    const memberQ = query(collectionGroup(db, 'members'), where('uid', '==', uid), limit(30));
    const memberSnap = await getDocs(memberQ);
    const memberships: WorkspaceMember[] = [];
    memberSnap.forEach((d) => {
      const data = d.data() as WorkspaceMember;
      memberships.push(data);
    });
    const workspaceIds = workspaceIdsForAuthenticatedUser(uid, memberships);
    for (const membership of memberships) {
      if (workspaceIds.includes(membership.workspaceId)) rolesByWorkspace[membership.workspaceId] = membership.role;
    }

    const ownedQ = query(collection(db, 'workspaces'), where('ownerId', '==', uid), limit(30));
    const ownedSnap = await getDocs(ownedQ);
    ownedSnap.forEach((d) => {
      const ws = d.data() as Workspace;
      workspaceMap.set(ws.id, ws);
      if (!rolesByWorkspace[ws.id]) {
        rolesByWorkspace[ws.id] = 'Owner';
      }
    });

    await Promise.all(
      workspaceIds
        .filter((id) => !workspaceMap.has(id))
        .map(async (wsId) => {
          const wsSnap = await getDoc(doc(db, 'workspaces', wsId));
          if (wsSnap.exists()) {
            const ws = wsSnap.data() as Workspace;
            workspaceMap.set(ws.id, ws);
          }
        })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'workspaces');
  }

  return {
    workspaces: Array.from(workspaceMap.values()),
    rolesByWorkspace,
  };
}

export async function findVerifiedInternalMetaWorkspaces(workspaces: Workspace[]): Promise<Workspace[]> {
  const candidates = workspaces.filter((workspace) => workspace.isReviewWorkspace === true && workspace.environmentMode === 'test' && workspace.status === 'active');
  const checks = await Promise.all(candidates.map(async (workspace) => {
    try {
      const snapshot = await getDoc(doc(db, 'workspaces', workspace.id, 'integrations', 'internal_meta_test'));
      const integration = snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } as Integration : null;
      return isVerifiedInternalMetaIntegration(workspace, integration) ? workspace : null;
    } catch {
      // The Firestore read is allowed only for an administrator or a member of this workspace.
      return null;
    }
  }));
  return checks.filter((workspace): workspace is Workspace => workspace !== null);
}

export async function createWorkspaceWithDefaults(params: {
  name: string;
  industry?: string;
  country?: string;
  currency: CurrencyCode;
  environmentMode: EnvironmentMode;
  isReviewWorkspace?: boolean;
}): Promise<Workspace> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');

  const tokenResult = await user.getIdTokenResult();
  const bakayiseDisplayName = typeof tokenResult.claims.bakayiseDisplayName === 'string'
    ? tokenResult.claims.bakayiseDisplayName
    : '';
  const bakayiseEmail = typeof tokenResult.claims.bakayiseEmail === 'string'
    ? tokenResult.claims.bakayiseEmail
    : '';
  const ownerName = (user.displayName || bakayiseDisplayName || user.email || bakayiseEmail || 'Owner').slice(0, 120);
  const ownerEmail = (user.email || bakayiseEmail).slice(0, 254);

  const workspaceId = makeSafeId('ws');
  const trimmedName = params.name.trim().slice(0, BLUEPRINT_LIMITS.WORKSPACE_NAME_MAX);
  const slug = `${slugify(trimmedName)}-${workspaceId.slice(-4)}`;

  const batch = writeBatch(db);
  const wsRef = doc(db, 'workspaces', workspaceId);
  const memberRef = doc(db, 'workspaces', workspaceId, 'members', user.uid);
  const billingRef = doc(db, 'workspaces', workspaceId, 'billing_accounts', 'default');
  const auditRef = doc(db, 'workspaces', workspaceId, 'audit_logs', makeSafeId('log'));

  const wsPayload: Workspace = {
    id: workspaceId,
    name: trimmedName,
    slug,
    ownerId: user.uid,
    industry: (params.industry || 'Technology').slice(0, 80),
    country: (params.country || 'ZA').slice(0, 4),
    currency: params.currency,
    environmentMode: params.environmentMode,
    status: 'active',
    isReviewWorkspace: Boolean(params.isReviewWorkspace),
    dataRetentionDays: 365,
  };

  batch.set(wsRef, {
    ...wsPayload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(memberRef, {
    uid: user.uid,
    workspaceId,
    displayName: ownerName,
    email: ownerEmail,
    role: 'Owner',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(billingRef, {
    id: 'default',
    workspaceId,
    plan: 'mvp_preview',
    billingEnabled: false,
    monthlyMessageLimit: 10000,
    promotionalCreditsUsd: 0,
    updatedAt: serverTimestamp(),
  });

  batch.set(auditRef, {
    id: auditRef.id,
    workspaceId,
    actorUid: user.uid,
    actorName: ownerName,
    action: 'workspace.created',
    resourceType: 'workspace',
    resourceId: workspaceId,
    summary: `Created workspace "${trimmedName}" (${params.environmentMode})`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${workspaceId}`);
  }

  return wsPayload;
}

export async function logWorkspaceAudit(
  workspaceId: string,
  action: string,
  resourceType: string,
  summary: string,
  resourceId?: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const logId = makeSafeId('log');
  const ref = doc(db, 'workspaces', workspaceId, 'audit_logs', logId);
  try {
    await setDoc(ref, {
      id: logId,
      workspaceId,
      actorUid: user.uid,
      actorName: (user.displayName || user.email || 'User').slice(0, 120),
      action: action.slice(0, 120),
      resourceType: resourceType.slice(0, 80),
      ...(resourceId ? { resourceId: resourceId.slice(0, 128) } : {}),
      summary: summary.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `workspaces/${workspaceId}/audit_logs/${logId}`);
  }
}

export async function loadWorkspaceBundle(workspaceId: string) {
  try {
    const [
      membersSnap,
      integrationsSnap,
      contactsSnap,
      conversationsSnap,
      templatesSnap,
      apiKeysSnap,
      webhooksSnap,
      deliveriesSnap,
      usageSnap,
      auditSnap,
      automationsSnap,
      agentsSnap,
    ] = await Promise.all([
      getDocs(query(collection(db, 'workspaces', workspaceId, 'members'), limit(50))),
      getDocs(query(collection(db, 'workspaces', workspaceId, 'integrations'), limit(50))),
      getDocs(query(collection(db, 'workspaces', workspaceId, 'contacts'), limit(100))),
      getDocs(query(collection(db, 'workspaces', workspaceId, 'conversations'), orderBy('updatedAt', 'desc'), limit(50))),
      getDocs(query(collection(db, 'workspaces', workspaceId, 'templates'), limit(50))),
      getDocs(query(collection(db, 'workspaces', workspaceId, 'api_keys'), limit(50))).catch(() => null),
      getDocs(query(collection(db, 'workspaces', workspaceId, 'webhooks'), limit(50))).catch(() => null),
      getDocs(query(collection(db, 'workspaces', workspaceId, 'webhook_deliveries'), orderBy('createdAt', 'desc'), limit(50))).catch(() => null),
      getDocs(query(collection(db, 'workspaces', workspaceId, 'usage_records'), orderBy('date', 'desc'), limit(60))),
      getDocs(query(collection(db, 'workspaces', workspaceId, 'audit_logs'), orderBy('createdAt', 'desc'), limit(60))),
      getDocs(query(collection(db, 'workspaces', workspaceId, 'automations'), limit(100))),
      getDocs(query(collection(db, 'workspaces', workspaceId, 'ai_agents'), limit(20))),
    ]);

    return {
      members: membersSnap.docs.map((d) => d.data() as WorkspaceMember),
      integrations: integrationsSnap.docs.map((d) => d.data() as Integration),
      contacts: contactsSnap.docs.map((d) => d.data() as Contact),
      conversations: conversationsSnap.docs.map((d) => d.data() as Conversation),
      templates: templatesSnap.docs.map((d) => d.data() as MessageTemplate),
      apiKeys: apiKeysSnap ? apiKeysSnap.docs.map((d) => d.data() as ApiKeyMeta) : [],
      webhooks: webhooksSnap ? webhooksSnap.docs.map((d) => d.data() as WebhookEndpoint) : [],
      webhookDeliveries: deliveriesSnap ? deliveriesSnap.docs.map((d) => d.data() as WebhookDelivery) : [],
      usageRecords: usageSnap.docs.map((d) => d.data() as UsageRecord),
      auditLogs: auditSnap.docs.map((d) => d.data() as AuditLog),
      automations: automationsSnap.docs.map((d) => d.data() as AutomationRule),
      aiAgents: agentsSnap.docs.map((d) => d.data() as AiAgentConfig),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}`);
  }
}

export function subscribeConversationMessages(
  workspaceId: string,
  conversationId: string,
  onData: (messages: Message[]) => void
): Unsubscribe {
  const path = `workspaces/${workspaceId}/conversations/${conversationId}/messages`;
  const q = query(collection(db, path), orderBy('createdAt', 'asc'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as Message));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeConversationNotes(
  workspaceId: string,
  conversationId: string,
  onData: (notes: InternalNote[]) => void
): Unsubscribe {
  const path = `workspaces/${workspaceId}/conversations/${conversationId}/notes`;
  const q = query(collection(db, path), orderBy('createdAt', 'asc'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as InternalNote));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function saveIntegrationMeta(workspaceId: string, integration: Omit<Integration, 'createdAt' | 'updatedAt'>) {
  const path = `workspaces/${workspaceId}/integrations/${integration.id}`;
  try {
    const ref = doc(db, path);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        label: integration.label,
        onboardingMethod: integration.onboardingMethod,
        mode: integration.mode,
        status: integration.status,
        wabaId: integration.wabaId || '',
        phoneNumberId: integration.phoneNumberId || '',
        displayPhoneNumber: integration.displayPhoneNumber || '',
        metaAppId: integration.metaAppId || '',
        graphApiVersion: integration.graphApiVersion || 'v22.0',
        hasStoredCredentials: integration.hasStoredCredentials,
        healthStatus: integration.healthStatus || 'healthy',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...integration,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateWorkspaceDetails(
  workspaceId: string,
  updates: Partial<Pick<Workspace, 'name' | 'slug' | 'industry' | 'country' | 'currency' | 'environmentMode' | 'dataRetentionDays'>>
) {
  const path = `workspaces/${workspaceId}`;
  try {
    await updateDoc(doc(db, path), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteWorkspaceRecord(workspaceId: string) {
  const path = `workspaces/${workspaceId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadPricingAndConfig(): Promise<{
  pricing: ProviderPricing[];
  platformConfig: PlatformConfig | null;
}> {
  try {
    const [pricingSnap, configSnap] = await Promise.all([
      getDocs(query(collection(db, 'provider_pricing'), limit(50))),
      getDoc(doc(db, 'platform_config', 'global')),
    ]);
    return {
      pricing: pricingSnap.docs.map((d) => d.data() as ProviderPricing),
      platformConfig: configSnap.exists() ? (configSnap.data() as PlatformConfig) : null,
    };
  } catch {
    return { pricing: [], platformConfig: null };
  }
}
