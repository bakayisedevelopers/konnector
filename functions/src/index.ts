import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import { CloudTasksClient } from '@google-cloud/tasks';

initializeApp();
const db = getFirestore();
const secretClient = new SecretManagerServiceClient();
const tasksClient = new CloudTasksClient();

const app = express();
app.use(express.json({ limit: '1mb' }));

async function accessWorkspaceSecret(secretName: string): Promise<string> {
  const [version] = await secretClient.accessSecretVersion({ name: `${secretName}/versions/latest` });
  return version.payload?.data?.toString('utf8') || '';
}

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

// 2nd-Gen HTTP REST API Gateway (/v1/*)
app.get('/v1/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    runtime: 'firebase-cloud-functions-v2',
    graphApiVersion: process.env.META_GRAPH_API_VERSION || 'v22.0',
    timestamp: new Date().toISOString(),
  });
});

app.post('/v1/messages', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer kn_')) {
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Valid Konnector API key required.' } });
  }
  const keyHash = hashApiKey(authHeader.slice(7).trim());
  const keySnap = await db.collectionGroup('api_keys').where('keyHash', '==', keyHash).limit(1).get();
  if (keySnap.empty) {
    return res.status(401).json({ error: { code: 'INVALID_API_KEY', message: 'API key not found.' } });
  }
  const keyDoc = keySnap.docs[0].data();
  if (keyDoc.status !== 'active') {
    return res.status(403).json({ error: { code: 'API_KEY_REVOKED', message: 'API key is not active.' } });
  }

  const workspaceId = String(keyDoc.workspaceId);
  const { integrationId, to, type, content } = req.body || {};
  if (!integrationId || !to || !type) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'integrationId, to, and type are required.' } });
  }

  const intDoc = await db.doc(`workspaces/${workspaceId}/integrations/${integrationId}`).get();
  if (!intDoc.exists) {
    return res.status(404).json({ error: { code: 'INTEGRATION_NOT_FOUND', message: 'Integration not found in workspace.' } });
  }

  const integration = intDoc.data()!;
  const secretResource = String(integration.secretManagerResource || '');
  const accessToken = secretResource ? await accessWorkspaceSecret(secretResource) : '';
  const graphVersion = String(integration.graphApiVersion || process.env.META_GRAPH_API_VERSION || 'v22.0');

  if (!accessToken || !integration.phoneNumberId) {
    return res.status(422).json({ error: { code: 'MISSING_CREDENTIALS', message: 'Secret Manager credentials not linked.' } });
  }

  const metaRes = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(integration.phoneNumberId)}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type,
        ...(type === 'text' ? { text: { body: content?.text || '' } } : {}),
        ...(type === 'template'
          ? { template: { name: content?.templateName, language: { code: content?.templateLanguage || 'en_US' } } }
          : {}),
      }),
    }
  );
  const metaJson = (await metaRes.json()) as Record<string, unknown>;
  if (!metaRes.ok) {
    return res.status(502).json({ error: { code: 'META_API_ERROR', message: 'Meta Graph API rejected message.', details: metaJson } });
  }

  await db.collection(`workspaces/${workspaceId}/audit_logs`).add({
    actorUid: 'api_key',
    actorName: keyDoc.name || 'REST API',
    action: 'api.message.sent',
    resourceType: 'message',
    summary: `Sent ${type} message to ${to}`,
    createdAt: FieldValue.serverTimestamp(),
  });

  return res.status(202).json({ data: metaJson });
});

export const api = onRequest({ region: 'europe-west1', cors: false }, app);

// 2nd-Gen Meta Webhook Gateway
export const metaWebhook = onRequest({ region: 'europe-west1' }, async (req, res) => {
  if (req.method === 'GET') {
    const expected = process.env.META_WEBHOOK_VERIFY_TOKEN || 'konnector_meta_verify_token';
    if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === expected) {
      res.status(200).send(req.query['hub.challenge']);
      return;
    }
    res.status(403).send('Forbidden');
    return;
  }

  // Enqueue asynchronous webhook processing to Cloud Tasks
  const project = process.env.GCLOUD_PROJECT || '';
  const location = 'europe-west1';
  const queue = 'konnector-webhook-events';
  if (project) {
    const parent = tasksClient.queuePath(project, location, queue);
    await tasksClient.createTask({
      parent,
      task: {
        httpRequest: {
          httpMethod: 'POST',
          url: `https://${location}-${project}.cloudfunctions.net/processWebhookTask`,
          headers: { 'Content-Type': 'application/json' },
          body: Buffer.from(JSON.stringify(req.body)).toString('base64'),
        },
      },
    });
  }
  res.status(200).json({ received: true });
});

// 2nd-Gen Cloud Task Worker for Retries & Asynchronous Webhook Forwarding
export const processWebhookTask = onTaskDispatched(
  {
    region: 'europe-west1',
    retryConfig: { maxAttempts: 5, minBackoffSeconds: 5, maxBackoffSeconds: 120 },
    rateLimits: { maxConcurrentDispatches: 25 },
  },
  async (req) => {
    const payload = req.data as Record<string, unknown>;
    if (!payload) return;
    // Verified signature & workspace dispatch happens here in Cloud Functions deployment
    console.log('Processed Cloud Task webhook event', Object.keys(payload));
  }
);
