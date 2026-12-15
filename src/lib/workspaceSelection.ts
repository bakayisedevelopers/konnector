export const WORKSPACE_QUERY_PARAM = 'workspaceId';
const PENDING_WORKSPACE_KEY = 'konnector_pending_workspace_deep_link';

export function readWorkspaceDeepLink(href: string): string | null {
  try {
    const value = new URL(href).searchParams.get(WORKSPACE_QUERY_PARAM)?.trim();
    return value && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** Preserve an authorized workspace deep link across a sign-in redirect. */
export function rememberWorkspaceDeepLink(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.searchParams.has(WORKSPACE_QUERY_PARAM)) {
    const requested = readWorkspaceDeepLink(href);
    if (!requested) {
      clearRememberedWorkspaceDeepLink();
      return null;
    }
    try {
      window.sessionStorage.setItem(PENDING_WORKSPACE_KEY, requested);
    } catch {
      // The URL remains available for the current page if session storage is blocked.
    }
    return requested;
  }

  try {
    const saved = window.sessionStorage.getItem(PENDING_WORKSPACE_KEY);
    return saved && /^[A-Za-z0-9_-]{1,128}$/.test(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function clearRememberedWorkspaceDeepLink(): void {
  try {
    window.sessionStorage.removeItem(PENDING_WORKSPACE_KEY);
  } catch {
    // A blocked session store does not affect ordinary workspace selection.
  }
}

export type WorkspaceSelectionResolution = {
  workspaceId: string | null;
  requestStatus: 'none' | 'authorized' | 'unavailable';
};

export function resolveWorkspaceSelection(
  requestedWorkspaceId: string | null,
  savedWorkspaceId: string | null,
  availableWorkspaceIds: string[],
): WorkspaceSelectionResolution {
  if (requestedWorkspaceId) {
    return availableWorkspaceIds.includes(requestedWorkspaceId)
      ? { workspaceId: requestedWorkspaceId, requestStatus: 'authorized' }
      : { workspaceId: null, requestStatus: 'unavailable' };
  }
  if (savedWorkspaceId && availableWorkspaceIds.includes(savedWorkspaceId)) {
    return { workspaceId: savedWorkspaceId, requestStatus: 'none' };
  }
  return { workspaceId: availableWorkspaceIds[0] || null, requestStatus: 'none' };
}

/** Only memberships whose stored UID matches the authenticated Firebase UID can expose a workspace. */
export function workspaceIdsForAuthenticatedUser(
  uid: string,
  memberships: Array<{ uid?: unknown; workspaceId?: unknown }>,
): string[] {
  const ids = new Set<string>();
  for (const membership of memberships) {
    if (membership.uid !== uid || typeof membership.workspaceId !== 'string') continue;
    if (/^[A-Za-z0-9_-]{1,128}$/.test(membership.workspaceId)) ids.add(membership.workspaceId);
  }
  return [...ids];
}

export function clearWorkspaceDeepLink(href: string): string {
  try {
    const url = new URL(href);
    url.searchParams.delete(WORKSPACE_QUERY_PARAM);
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return href;
  }
}
