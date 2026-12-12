import { describe, expect, it } from 'vitest';
import { accountDeletionMayProceed, hasRecentAuthTime, workspaceDeletionAuthorized } from '../functions/src/deletion.js';

describe('destructive lifecycle authorization', () => {
  const now = 1_900_000_000_000;

  it('requires a recent, non-future Firebase auth time', () => {
    const seconds = now / 1000;
    expect(hasRecentAuthTime(seconds - 299, now)).toBe(true);
    expect(hasRecentAuthTime(seconds - 301, now)).toBe(false);
    expect(hasRecentAuthTime(seconds + 61, now)).toBe(false);
    expect(hasRecentAuthTime('1900000000', now)).toBe(false);
  });

  it('requires matching owner, membership role, and exact workspace name', () => {
    const workspace = { ownerId: 'uid-a', name: 'Acme' };
    expect(workspaceDeletionAuthorized(workspace, 'uid-a', 'Owner', 'Acme')).toBe(true);
    expect(workspaceDeletionAuthorized(workspace, 'uid-b', 'Owner', 'Acme')).toBe(false);
    expect(workspaceDeletionAuthorized(workspace, 'uid-a', 'Administrator', 'Acme')).toBe(false);
    expect(workspaceDeletionAuthorized(workspace, 'uid-a', 'Owner', 'acme')).toBe(false);
  });

  it('requires exact account confirmation and zero owned workspaces', () => {
    expect(accountDeletionMayProceed(0, 'DELETE MY ACCOUNT')).toBe(true);
    expect(accountDeletionMayProceed(1, 'DELETE MY ACCOUNT')).toBe(false);
    expect(accountDeletionMayProceed(0, 'delete my account')).toBe(false);
  });
});
