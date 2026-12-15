import { describe, expect, it } from 'vitest';
import {
  CANONICAL_META_REVIEW_WORKSPACE_ID,
  isCanonicalMetaReviewWorkspace,
  isEligibleExistingAuthUser,
  isMetaReviewMemberRole,
  metaReviewMembershipAuditAction,
  parseMetaReviewMemberIdentifier,
} from '../functions/src/metaReviewMembership.js';

const canonical = {
  id: CANONICAL_META_REVIEW_WORKSPACE_ID,
  name: 'Konnector Meta Review Test Workspace',
  isReviewWorkspace: true,
  environmentMode: 'test',
  status: 'active',
  deletionStatus: 'active',
};

describe('Meta Review workspace membership access', () => {
  it('accepts only the existing active canonical internal test workspace', () => {
    expect(isCanonicalMetaReviewWorkspace(CANONICAL_META_REVIEW_WORKSPACE_ID, canonical)).toBe(true);
    expect(isCanonicalMetaReviewWorkspace('review_another', { ...canonical, id: 'review_another' })).toBe(false);
    expect(isCanonicalMetaReviewWorkspace(CANONICAL_META_REVIEW_WORKSPACE_ID, { ...canonical, isReviewWorkspace: false })).toBe(false);
    expect(isCanonicalMetaReviewWorkspace(CANONICAL_META_REVIEW_WORKSPACE_ID, { ...canonical, status: 'suspended' })).toBe(false);
    expect(isCanonicalMetaReviewWorkspace(CANONICAL_META_REVIEW_WORKSPACE_ID, { ...canonical, deletionStatus: 'deletion_requested' })).toBe(false);
  });

  it('parses a verified existing account by normalized email or exact UID', () => {
    expect(parseMetaReviewMemberIdentifier(' Person@Example.com ')).toEqual({ kind: 'email', value: 'person@example.com' });
    expect(parseMetaReviewMemberIdentifier('firebase_uid-123')).toEqual({ kind: 'uid', value: 'firebase_uid-123' });
    expect(parseMetaReviewMemberIdentifier('not an email')).toBeNull();
    expect(parseMetaReviewMemberIdentifier('uid/with/path')).toBeNull();
  });

  it('requires an existing enabled Firebase account with a verified email', () => {
    expect(isEligibleExistingAuthUser({ uid: 'u1', email: 'user@example.com', emailVerified: true, disabled: false })).toBe(true);
    expect(isEligibleExistingAuthUser({ uid: 'u1', email: 'user@example.com', emailVerified: false })).toBe(false);
    expect(isEligibleExistingAuthUser({ uid: 'u1', email: 'user@example.com', emailVerified: true, disabled: true })).toBe(false);
    expect(isEligibleExistingAuthUser({ uid: 'u1', emailVerified: true })).toBe(false);
  });

  it('allows workspace roles only and excludes Owner and platform administrator roles', () => {
    expect(isMetaReviewMemberRole('Developer')).toBe(true);
    expect(isMetaReviewMemberRole('Administrator')).toBe(true);
    expect(isMetaReviewMemberRole('Owner')).toBe(false);
    expect(isMetaReviewMemberRole('Super Admin')).toBe(false);
  });

  it('distinguishes grants, role changes and idempotent repeats for audit behavior', () => {
    expect(metaReviewMembershipAuditAction(undefined, 'Developer')).toBe('workspace.member.granted');
    expect(metaReviewMembershipAuditAction('Viewer', 'Developer')).toBe('workspace.member.role_updated');
    expect(metaReviewMembershipAuditAction('Developer', 'Developer')).toBe('unchanged');
  });
});
