export function hasRecentAuthTime(authTime: unknown, nowMs = Date.now()): boolean {
  if (typeof authTime !== 'number' || !Number.isFinite(authTime) || authTime <= 0) return false;
  const nowSeconds = nowMs / 1000;
  return authTime <= nowSeconds + 60 && nowSeconds - authTime <= 5 * 60;
}

export function workspaceDeletionAuthorized(
  workspace: Record<string, unknown>,
  uid: string,
  memberRole: unknown,
  confirmation: unknown,
): boolean {
  return workspace.ownerId === uid && memberRole === 'Owner' &&
    typeof workspace.name === 'string' && confirmation === workspace.name;
}

export function accountDeletionMayProceed(ownedWorkspaceCount: number, confirmation: unknown): boolean {
  return Number.isInteger(ownedWorkspaceCount) && ownedWorkspaceCount === 0 && confirmation === 'DELETE MY ACCOUNT';
}
