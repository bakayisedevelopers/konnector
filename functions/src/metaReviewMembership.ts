export const CANONICAL_META_REVIEW_WORKSPACE_ID = 'review_2626f47581a3df379109e64a';

export const META_REVIEW_MEMBER_ROLES = ['Administrator', 'Developer', 'Agent', 'Viewer'] as const;
export type MetaReviewMemberRole = (typeof META_REVIEW_MEMBER_ROLES)[number];

export function parseMetaReviewMemberIdentifier(value: unknown):
  | { kind: 'email'; value: string }
  | { kind: 'uid'; value: string }
  | null {
  if (typeof value !== 'string') return null;
  const identifier = value.trim();
  if (!identifier || identifier.length > 254 || /[\u0000-\u001f\u007f]/.test(identifier)) return null;
  if (identifier.includes('@')) {
    const email = identifier.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? { kind: 'email', value: email } : null;
  }
  return /^[A-Za-z0-9_-]{1,128}$/.test(identifier)
    ? { kind: 'uid', value: identifier }
    : null;
}

export function isMetaReviewMemberRole(value: unknown): value is MetaReviewMemberRole {
  return typeof value === 'string' && (META_REVIEW_MEMBER_ROLES as readonly string[]).includes(value);
}

export function isEligibleExistingAuthUser(user: {
  uid?: unknown;
  email?: unknown;
  emailVerified?: unknown;
  disabled?: unknown;
}): boolean {
  return typeof user.uid === 'string' && user.uid.length > 0 &&
    typeof user.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email) &&
    user.emailVerified === true && user.disabled !== true;
}

export function isCanonicalMetaReviewWorkspace(workspaceId: string, data: Record<string, unknown>): boolean {
  return workspaceId === CANONICAL_META_REVIEW_WORKSPACE_ID &&
    data.id === CANONICAL_META_REVIEW_WORKSPACE_ID &&
    data.isReviewWorkspace === true &&
    data.environmentMode === 'test' &&
    data.status === 'active' &&
    data.deletionStatus !== 'deletion_requested';
}

export function metaReviewMembershipAuditAction(
  previousRole: unknown,
  nextRole: MetaReviewMemberRole,
): 'workspace.member.granted' | 'workspace.member.role_updated' | 'unchanged' {
  if (previousRole === nextRole) return 'unchanged';
  return typeof previousRole === 'string' ? 'workspace.member.role_updated' : 'workspace.member.granted';
}
