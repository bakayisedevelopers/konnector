import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Firestore Security Rules Structural & Eight-Pillar Verification', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  it('uses rules_version 2 and starts with a default-deny global safety net', () => {
    expect(rules).toContain("rules_version = '2';");
    expect(rules).toContain('match /{document=**}');
    expect(rules).toContain('allow read, write: if false;');
  });

  it('enforces email_verified == true on verified writes and admin checks', () => {
    expect(rules).toContain('request.auth.token.email_verified == true');
    expect(rules).toContain('isVerifiedUser()');
    expect(rules).toContain("request.auth.token.email == 'bakayise.developers@gmail.com'");
  });

  it('enforces path variable hardening (isValidId) and strict key allowlists (hasOnly)', () => {
    expect(rules).toContain("id.matches('^[a-zA-Z0-9_\\\\-]+$')");
    expect(rules).toContain('data.keys().hasOnly(');
    expect(rules).toContain('affectedKeys().hasOnly(');
  });

  it('isolates PII under /users/{userId}/private and prevents self-role escalation', () => {
    expect(rules).toContain('match /private/{docId}');
    expect(rules).toContain("incoming().role in ['Administrator', 'Developer', 'Agent', 'Viewer']");
    expect(rules).toContain('getAfter(/databases/$(database)/documents/workspaces/$(workspaceId)).data.ownerId == request.auth.uid');
  });

  it('enforces Query Enforcer on list rules and server timestamps', () => {
    expect(rules).toContain('resource.data.uid == request.auth.uid');
    expect(rules).toContain('resource.data.ownerId == request.auth.uid');
    expect(rules).toContain('request.time');
  });

  it('blocks client workspace access after a server deletion request is recorded', () => {
    expect(rules).toContain('function workspaceAllowsClientAccess(workspaceId)');
    expect(rules).toContain("data.deletionStatus == 'active'");
    expect(rules).toContain('workspaceAllowsClientAccess(workspaceId) &&');
    expect(rules).toContain("data.deletionStatus in ['active', 'deletion_requested']");
  });
});
