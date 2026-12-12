import { FieldPath, FieldValue, Timestamp, type Firestore, type Query } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { isRetentionDryRun, normalizeRetentionDays, retentionCutoff, storageObjectPathFromUrl } from './lifecycle.js';

const PAGE_SIZE = 200;
const MAX_PAGES_PER_QUERY = 5;
const MAX_WORKSPACES_PER_RUN = 25;

export interface RetentionSweepResult {
  dryRun: boolean;
  workspacesScanned: number;
  messages: number;
  notes: number;
  conversations: number;
  contacts: number;
  media: number;
  webhookPayloads: number;
  webhookDeliveries: number;
  unmatchedWebhookPayloads: number;
  deletedWabaTombstones: number;
  truncatedQueries: number;
}

function timestampDate(value: unknown): Date | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    const date = value.toDate();
    return date instanceof Date && Number.isFinite(date.getTime()) ? date : null;
  }
  return null;
}

async function deleteStorageMedia(value: unknown, bucket: ReturnType<ReturnType<typeof getStorage>['bucket']>): Promise<void> {
  const objectPath = storageObjectPathFromUrl(value, bucket.name);
  if (!objectPath) return;
  await bucket.file(objectPath).delete({ ignoreNotFound: true });
}

async function processExpiredQuery(
  baseQuery: Query,
  dryRun: boolean,
  bucket: ReturnType<ReturnType<typeof getStorage>['bucket']>,
  expectedWorkspaceId?: string,
): Promise<{ count: number; truncated: boolean }> {
  let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  let count = 0;
  let pages = 0;
  for (;;) {
    let query = baseQuery.limit(PAGE_SIZE);
    if (cursor) query = query.startAfter(cursor);
    const snapshot = await query.get();
    if (snapshot.empty) return { count, truncated: false };
    const eligible = expectedWorkspaceId
      ? snapshot.docs.filter((document) => document.ref.path.startsWith(`workspaces/${expectedWorkspaceId}/`))
      : snapshot.docs;
    count += eligible.length;
    if (!dryRun && eligible.length) {
      for (const document of eligible) await deleteStorageMedia(document.get('mediaUrl'), bucket);
      const batch = baseQuery.firestore.batch();
      for (const document of eligible) batch.delete(document.ref);
      await batch.commit();
    }
    pages += 1;
    cursor = snapshot.docs[snapshot.docs.length - 1];
    if (snapshot.size < PAGE_SIZE) return { count, truncated: false };
    if (pages >= MAX_PAGES_PER_QUERY) return { count, truncated: true };
  }
}

async function childrenAreExpired(
  conversationRef: FirebaseFirestore.DocumentReference,
  cutoff: Timestamp,
): Promise<boolean> {
  for (const collectionName of ['messages', 'notes']) {
    let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    for (;;) {
      let query = conversationRef.collection(collectionName).orderBy(FieldPath.documentId()).limit(PAGE_SIZE);
      if (cursor) query = query.startAfter(cursor);
      const snapshot = await query.get();
      if (snapshot.empty) break;
      for (const child of snapshot.docs) {
        const createdAt = timestampDate(child.get('createdAt'));
        // Preserve records with missing or malformed timestamps rather than guessing their age.
        if (!createdAt || createdAt.getTime() >= cutoff.toDate().getTime()) return false;
      }
      cursor = snapshot.docs[snapshot.docs.length - 1];
      if (snapshot.size < PAGE_SIZE) break;
    }
  }
  return true;
}

export async function runRetentionSweep(
  db: Firestore,
  options: { dryRun?: boolean; now?: Date; maxWorkspaces?: number } = {},
): Promise<RetentionSweepResult> {
  const dryRun = options.dryRun ?? isRetentionDryRun(process.env.RETENTION_DRY_RUN);
  const now = options.now || new Date();
  const maxWorkspaces = options.maxWorkspaces || MAX_WORKSPACES_PER_RUN;
  const result: RetentionSweepResult = {
    dryRun,
    workspacesScanned: 0,
    messages: 0,
    notes: 0,
    conversations: 0,
    contacts: 0,
    media: 0,
    webhookPayloads: 0,
    webhookDeliveries: 0,
    unmatchedWebhookPayloads: 0,
    deletedWabaTombstones: 0,
    truncatedQueries: 0,
  };
  const bucket = getStorage().bucket();
  const stateRef = db.doc('retention_state/workspace_cursor');
  const state = await stateRef.get();
  const cursorId = typeof state.data()?.lastWorkspaceId === 'string' ? String(state.data()?.lastWorkspaceId) : '';
  const base = db.collection('workspaces').orderBy(FieldPath.documentId());
  let pageQuery = cursorId ? base.startAfter(cursorId).limit(maxWorkspaces) : base.limit(maxWorkspaces);
  let workspaces = await pageQuery.get();
  if (workspaces.empty && cursorId) workspaces = await base.limit(maxWorkspaces).get();
  const lastWorkspaceId = workspaces.size === maxWorkspaces ? workspaces.docs[workspaces.docs.length - 1].id : '';
  await stateRef.set({ lastWorkspaceId: lastWorkspaceId || FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });

  // Unmatched/diagnostic webhook payloads cannot inherit a workspace preference. Keep them for
  // a bounded 30-day troubleshooting window; PARTNER_ADDED routing metadata is stored separately.
  const unmatchedCutoff = Timestamp.fromDate(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000));
  const unmatchedResult = await processExpiredQuery(
    db.collection('meta_webhook_unassigned').where('receivedAt', '<', unmatchedCutoff).orderBy('receivedAt', 'asc'),
    dryRun, bucket,
  );
  result.unmatchedWebhookPayloads = unmatchedResult.count;
  if (unmatchedResult.truncated) result.truncatedQueries += 1;

  const tombstones = await processExpiredQuery(
    db.collection('meta_deleted_waba_tombstones').where('expiresAt', '<', Timestamp.fromDate(now)).orderBy('expiresAt', 'asc'),
    dryRun, bucket,
  );
  result.deletedWabaTombstones = tombstones.count;
  if (tombstones.truncated) result.truncatedQueries += 1;

  for (const workspaceDocument of workspaces.docs) {
    const workspaceId = workspaceDocument.id;
    const retentionDays = normalizeRetentionDays(workspaceDocument.get('dataRetentionDays'));
    const cutoffDate = retentionCutoff(now, retentionDays);
    const cutoff = Timestamp.fromDate(cutoffDate);
    const workspaceRef = db.doc(`workspaces/${workspaceId}`);

    const messageResult = await processExpiredQuery(
      db.collectionGroup('messages')
        .where('workspaceId', '==', workspaceId)
        .where('createdAt', '<', cutoff)
        .orderBy('createdAt', 'asc'),
      dryRun, bucket, workspaceId,
    );
    result.messages += messageResult.count;
    if (messageResult.truncated) result.truncatedQueries += 1;

    const noteResult = await processExpiredQuery(
      db.collectionGroup('notes')
        .where('workspaceId', '==', workspaceId)
        .where('createdAt', '<', cutoff)
        .orderBy('createdAt', 'asc'),
      dryRun, bucket, workspaceId,
    );
    result.notes += noteResult.count;
    if (noteResult.truncated) result.truncatedQueries += 1;

    const eventResult = await processExpiredQuery(
      workspaceRef.collection('meta_webhook_events').where('receivedAt', '<', cutoff).orderBy('receivedAt', 'asc'),
      dryRun, bucket,
    );
    result.webhookPayloads += eventResult.count;
    if (eventResult.truncated) result.truncatedQueries += 1;

    const deliveryResult = await processExpiredQuery(
      workspaceRef.collection('webhook_deliveries').where('createdAt', '<', cutoff).orderBy('createdAt', 'asc'),
      dryRun, bucket,
    );
    result.webhookDeliveries += deliveryResult.count;
    if (deliveryResult.truncated) result.truncatedQueries += 1;

    let mediaCursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    let mediaPages = 0;
    for (;;) {
      let mediaQuery = workspaceRef.collection('media').where('createdAt', '<', cutoff).orderBy('createdAt', 'asc').limit(PAGE_SIZE);
      if (mediaCursor) mediaQuery = mediaQuery.startAfter(mediaCursor);
      const mediaSnapshot = await mediaQuery.get();
      if (mediaSnapshot.empty) break;
      for (const media of mediaSnapshot.docs) {
        const objectPath = media.get('storagePath');
        if (typeof objectPath !== 'string' || !objectPath.startsWith(`workspaces/${workspaceId}/media/`)) continue;
        result.media += 1;
        if (!dryRun) {
          await bucket.file(objectPath).delete({ ignoreNotFound: true });
          await media.ref.delete();
        }
      }
      mediaCursor = mediaSnapshot.docs[mediaSnapshot.docs.length - 1];
      mediaPages += 1;
      if (mediaSnapshot.size < PAGE_SIZE) break;
      if (mediaPages >= MAX_PAGES_PER_QUERY) { result.truncatedQueries += 1; break; }
    }

    let conversationCursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    let conversationPages = 0;
    for (;;) {
      let conversationQuery = workspaceRef.collection('conversations').orderBy(FieldPath.documentId()).limit(PAGE_SIZE);
      if (conversationCursor) conversationQuery = conversationQuery.startAfter(conversationCursor);
      const conversations = await conversationQuery.get();
      if (conversations.empty) break;
      for (const conversation of conversations.docs) {
        const updatedAt = timestampDate(conversation.get('updatedAt'));
        if (!updatedAt || updatedAt.getTime() >= cutoffDate.getTime()) continue;
        const expired = await childrenAreExpired(conversation.ref, cutoff);
        if (!expired) {
          if (!dryRun) {
            await conversation.ref.update({
              lastMessagePreview: FieldValue.delete(),
              contactName: FieldValue.delete(),
              contactPhone: FieldValue.delete(),
            });
          }
          continue;
        }
        result.conversations += 1;
        if (!dryRun) await db.recursiveDelete(conversation.ref);
      }
      conversationPages += 1;
      conversationCursor = conversations.docs[conversations.docs.length - 1];
      if (conversations.size < PAGE_SIZE) break;
      if (conversationPages >= MAX_PAGES_PER_QUERY) {
        result.truncatedQueries += 1;
        break;
      }
    }

    const staleContacts = workspaceRef.collection('contacts')
      .where('updatedAt', '<', cutoff).orderBy('updatedAt', 'asc');
    let contactCursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    let contactPages = 0;
    for (;;) {
      let contactQuery = staleContacts.limit(PAGE_SIZE);
      if (contactCursor) contactQuery = contactQuery.startAfter(contactCursor);
      const contactSnapshot = await contactQuery.get();
      if (contactSnapshot.empty) break;
      const deletable = [] as typeof contactSnapshot.docs;
      for (const contact of contactSnapshot.docs) {
        const activeConversation = await workspaceRef.collection('conversations')
          .where('contactId', '==', contact.id).limit(1).get();
        if (activeConversation.empty) {
          result.contacts += 1;
          deletable.push(contact);
        }
      }
      if (!dryRun && deletable.length) {
        const batch = db.batch();
        for (const contact of deletable) batch.delete(contact.ref);
        await batch.commit();
      }
      contactCursor = contactSnapshot.docs[contactSnapshot.docs.length - 1];
      contactPages += 1;
      if (contactSnapshot.size < PAGE_SIZE) break;
      if (contactPages >= MAX_PAGES_PER_QUERY) {
        result.truncatedQueries += 1;
        break;
      }
    }
  }
  result.workspacesScanned = workspaces.size;
  return result;
}
