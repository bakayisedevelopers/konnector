import crypto from 'node:crypto';
import type { WebhookEventType } from '../src/shared/types.ts';
import { decryptSecret, signWebhookPayload, validateSafeWebhookUrl } from './security.ts';
import { getVault, recordUsageInVault, saveVault, type StoredWebhookDelivery } from './vault.ts';

async function attemptDelivery(
  url: string,
  payloadJson: string,
  signingSecret: string,
  event: string,
  deliveryId: string
): Promise<{ ok: boolean; httpStatus: number; error?: string }> {
  const safeCheck = await validateSafeWebhookUrl(url);
  if (!safeCheck.ok) {
    return { ok: false, httpStatus: 0, error: safeCheck.reason };
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signWebhookPayload(payloadJson, signingSecret, timestamp);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(safeCheck.url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Konnector-Event': event,
        'X-Konnector-Delivery': deliveryId,
        'X-Konnector-Signature': signature,
      },
      body: payloadJson,
      signal: controller.signal,
    });
    clearTimeout(timeout);
    return {
      ok: res.ok,
      httpStatus: res.status,
      error: res.ok ? undefined : `Endpoint responded with HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: 0,
      error: err instanceof Error ? err.message : 'Network delivery error',
    };
  }
}

export async function dispatchWorkspaceWebhooks(
  workspaceId: string,
  event: WebhookEventType,
  data: Record<string, unknown>
): Promise<StoredWebhookDelivery[]> {
  const vault = getVault();
  const matching = Object.values(vault.webhooks).filter(
    (wh) => wh.workspaceId === workspaceId && wh.enabled && wh.events.includes(event)
  );

  const results: StoredWebhookDelivery[] = [];
  for (const endpoint of matching) {
    const deliveryId = `del_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const payloadJson = JSON.stringify({
      id: deliveryId,
      event,
      workspaceId,
      createdAt: new Date().toISOString(),
      data,
    });

    let signingSecret = '';
    try {
      signingSecret = decryptSecret(endpoint.encryptedSigningSecret);
    } catch {
      signingSecret = 'unavailable';
    }

    const attempt = await attemptDelivery(endpoint.url, payloadJson, signingSecret, event, deliveryId);
    const delivery: StoredWebhookDelivery = {
      id: deliveryId,
      workspaceId,
      webhookId: endpoint.id,
      url: endpoint.url,
      event,
      payloadJson,
      status: attempt.ok ? 'delivered' : 'retrying',
      httpStatus: attempt.httpStatus,
      attempts: 1,
      lastError: attempt.error,
      createdAt: new Date().toISOString(),
    };

    vault.webhookDeliveries.unshift(delivery);
    if (vault.webhookDeliveries.length > 500) {
      vault.webhookDeliveries = vault.webhookDeliveries.slice(0, 500);
    }
    recordUsageInVault({ workspaceId, webhookDeliveries: 1 });
    results.push(delivery);

    // Schedule exponential backoff retry in background if failed (non-blocking)
    if (!attempt.ok && process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
      scheduleExponentialRetry(delivery.id, endpoint.encryptedSigningSecret, 1);
    }
  }

  saveVault();
  return results;
}

function scheduleExponentialRetry(deliveryId: string, encryptedSecret: string, retryNum: number): void {
  if (retryNum > 3) return;
  const delayMs = Math.pow(2, retryNum) * 1000;
  setTimeout(async () => {
    const vault = getVault();
    const delivery = vault.webhookDeliveries.find((d) => d.id === deliveryId);
    if (!delivery || delivery.status === 'delivered') return;

    let secret = '';
    try {
      secret = decryptSecret(encryptedSecret);
    } catch {
      return;
    }

    const attempt = await attemptDelivery(delivery.url, delivery.payloadJson, secret, delivery.event, delivery.id);
    delivery.attempts += 1;
    delivery.httpStatus = attempt.httpStatus;
    delivery.lastError = attempt.error;
    if (attempt.ok) {
      delivery.status = 'delivered';
    } else if (delivery.attempts >= 4) {
      delivery.status = 'failed';
    } else {
      delivery.status = 'retrying';
      scheduleExponentialRetry(deliveryId, encryptedSecret, retryNum + 1);
    }
    saveVault();
  }, delayMs);
}

export async function retryWebhookDeliveryNow(deliveryId: string): Promise<StoredWebhookDelivery | null> {
  const vault = getVault();
  const delivery = vault.webhookDeliveries.find((d) => d.id === deliveryId);
  if (!delivery) return null;
  const endpoint = vault.webhooks[delivery.webhookId];
  if (!endpoint) return null;

  const secret = decryptSecret(endpoint.encryptedSigningSecret);
  const attempt = await attemptDelivery(delivery.url, delivery.payloadJson, secret, delivery.event, delivery.id);
  delivery.attempts += 1;
  delivery.httpStatus = attempt.httpStatus;
  delivery.lastError = attempt.error;
  delivery.status = attempt.ok ? 'delivered' : 'failed';
  saveVault();
  return delivery;
}
