import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearRememberedWorkspaceDeepLink, clearWorkspaceDeepLink, readWorkspaceDeepLink, rememberWorkspaceDeepLink, resolveWorkspaceSelection, workspaceIdsForAuthenticatedUser } from '../src/lib/workspaceSelection.ts';

describe('workspace deep links', () => {
  const available = ['review_2626f47581a3df379109e64a', 'customer_workspace'];

  afterEach(() => vi.unstubAllGlobals());

  it('prefers an authorized explicit request over persisted selection and does not fall back when it is unavailable', () => {
    expect(resolveWorkspaceSelection(available[0], 'customer_workspace', available)).toEqual({
      workspaceId: available[0], requestStatus: 'authorized',
    });
    expect(resolveWorkspaceSelection('foreign_workspace', 'customer_workspace', available)).toEqual({
      workspaceId: null, requestStatus: 'unavailable',
    });
  });

  it('uses the saved workspace after refresh and falls back to the first authorized workspace', () => {
    expect(resolveWorkspaceSelection(null, 'customer_workspace', available)).toEqual({
      workspaceId: 'customer_workspace', requestStatus: 'none',
    });
    expect(resolveWorkspaceSelection(null, 'removed_workspace', available)).toEqual({
      workspaceId: available[0], requestStatus: 'none',
    });
    expect(resolveWorkspaceSelection(null, null, [])).toEqual({ workspaceId: null, requestStatus: 'none' });
  });

  it('preserves the requested ID when opening the main app from another domain', () => {
    const href = `https://konnector.bakayise.com/?workspaceId=${available[0]}&tab=inbox#conversation`;
    expect(readWorkspaceDeepLink(href)).toBe(available[0]);
    expect(clearWorkspaceDeepLink(href)).toBe('/?tab=inbox#conversation');
    expect(readWorkspaceDeepLink('https://konnector.bakayise.com/?workspaceId=bad%2Fid')).toBeNull();
  });

  it('remembers a deep link across sign-in and callback redirects until authorized discovery consumes it', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('window', { sessionStorage: {
      setItem: (key: string, value: string) => values.set(key, value),
      getItem: (key: string) => values.get(key) || null,
      removeItem: (key: string) => values.delete(key),
    } });
    expect(rememberWorkspaceDeepLink(`https://konnector.bakayise.com/?workspaceId=${available[0]}`)).toBe(available[0]);
    expect(rememberWorkspaceDeepLink('https://konnector.bakayise.com/auth/bakayise/callback?state=opaque')).toBe(available[0]);
    clearRememberedWorkspaceDeepLink();
    expect(rememberWorkspaceDeepLink('https://konnector.bakayise.com/')).toBeNull();
  });

  it('does not revive a stale saved link when a new explicit link is invalid', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('window', { sessionStorage: {
      setItem: (key: string, value: string) => values.set(key, value),
      getItem: (key: string) => values.get(key) || null,
      removeItem: (key: string) => values.delete(key),
    } });
    rememberWorkspaceDeepLink(`https://konnector.bakayise.com/?workspaceId=${available[0]}`);
    expect(rememberWorkspaceDeepLink('https://konnector.bakayise.com/?workspaceId=bad%2Fid')).toBeNull();
    expect(values.size).toBe(0);
  });

  it('discovers review workspaces only from a membership for the currently authenticated UID', () => {
    expect(workspaceIdsForAuthenticatedUser('admin_uid', [
      { uid: 'admin_uid', workspaceId: available[0] },
      { uid: 'other_uid', workspaceId: 'other_review_workspace' },
      { uid: 'admin_uid', workspaceId: available[0] },
      { uid: 'admin_uid', workspaceId: '../invalid' },
    ])).toEqual([available[0]]);
  });

  it('allows later workspace switching to persist after the initial deep link is consumed', () => {
    const consumedHref = clearWorkspaceDeepLink(`https://konnector.bakayise.com/?workspaceId=${available[0]}`);
    const manuallySelectedWorkspace = 'customer_workspace';
    expect(readWorkspaceDeepLink(`https://konnector.bakayise.com${consumedHref}`)).toBeNull();
    expect(resolveWorkspaceSelection(null, manuallySelectedWorkspace, available)).toEqual({
      workspaceId: 'customer_workspace', requestStatus: 'none',
    });
  });
});
