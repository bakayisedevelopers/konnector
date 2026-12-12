import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collectionGroup, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';

let env: RulesTestEnvironment;
const emulatorAvailable = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

beforeAll(async () => {
  if (!emulatorAvailable) return;
  env = await initializeTestEnvironment({
    projectId: 'demo-konnector-phase2',
    firestore: { rules: fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8') },
  });
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'workspaces/ws_a'), {
      id: 'ws_a', name: 'Acme Workspace', slug: 'acme-workspace', ownerId: 'owner_a', currency: 'ZAR',
      environmentMode: 'development', status: 'active', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'workspaces/ws_a/members/owner_a'), {
      uid: 'owner_a', workspaceId: 'ws_a', displayName: 'Owner', role: 'Owner', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'workspaces/ws_a/contacts/c_a'), {
      id: 'c_a', workspaceId: 'ws_a', name: 'Synthetic contact', phone: '+15550000001', channel: 'whatsapp',
      optInStatus: 'pending', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
  });
});

afterAll(async () => { if (env) await env.cleanup(); });

describe.skipIf(!emulatorAvailable)('Firestore emulator tenant and consent security', () => {
  it('allows a verified workspace member to read only their own workspace', async () => {
    const memberDb = env.authenticatedContext('owner_a', { email_verified: true }).firestore();
    const outsiderDb = env.authenticatedContext('outsider_b', { email_verified: true }).firestore();
    await assertSucceeds(getDoc(doc(memberDb, 'workspaces/ws_a/contacts/c_a')));
    await assertFails(getDoc(doc(outsiderDb, 'workspaces/ws_a/contacts/c_a')));
  });

  it('returns workspace memberships through the collection-group uid query', async () => {
    const db = env.authenticatedContext('owner_a', { email_verified: true }).firestore();
    const memberships = await assertSucceeds(getDocs(query(
      collectionGroup(db, 'members'), where('uid', '==', 'owner_a'), limit(30),
    )));
    expect(memberships.docs.map((membership) => membership.ref.path)).toContain('workspaces/ws_a/members/owner_a');
  });

  it('grants administrator access to the verified Bakayise admin email only', async () => {
    const adminDb = env.authenticatedContext('platform_admin', {
      email: 'bakayise.developers@gmail.com', email_verified: true,
    }).firestore();
    const unverifiedDb = env.authenticatedContext('unverified_admin', {
      email: 'bakayise.developers@gmail.com', email_verified: false,
    }).firestore();
    await assertSucceeds(getDoc(doc(adminDb, 'users/owner_a')));
    await assertFails(getDoc(doc(unverifiedDb, 'users/owner_a')));
  });

  it('blocks clients from writing backend-only consent history and media metadata', async () => {
    const db = env.authenticatedContext('owner_a', { email_verified: true }).firestore();
    await assertFails(setDoc(doc(db, 'workspaces/ws_a/contacts/c_a/consent_history/event_1'), {
      status: 'opted_in', source: 'website', purpose: 'updates', operatorUid: 'owner_a', createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(db, 'workspaces/ws_a/media/media_1'), { id: 'media_1', workspaceId: 'ws_a' }));
  });

  it('prevents members from clearing the server deletion gate', async () => {
    const db = env.authenticatedContext('owner_a', { email_verified: true }).firestore();
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'workspaces/ws_a'), { deletionStatus: 'deletion_requested' });
    });
    await assertFails(getDoc(doc(db, 'workspaces/ws_a/contacts/c_a')));
    await assertFails(updateDoc(doc(db, 'workspaces/ws_a'), { deletionStatus: 'active', updatedAt: serverTimestamp() }));
  });
});
