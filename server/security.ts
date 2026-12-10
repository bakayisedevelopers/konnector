import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

// Master encryption key from env or ephemeral in-memory 32-byte key (never hardcoded)
const FALLBACK_KEY = crypto.randomBytes(32);

function getEncryptionKey(): Buffer {
  const raw = process.env.KONNECTOR_MASTER_KEY?.trim();
  if (!raw) {
    return FALLBACK_KEY;
  }
  if (/^[a-fA-F0-9]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret payload');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function generateApiKey(environment: 'test' | 'production'): {
  fullKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const prefix = environment === 'production' ? 'kn_live_' : 'kn_test_';
  const token = crypto.randomBytes(24).toString('base64url');
  const fullKey = `${prefix}${token}`;
  const keyPrefix = fullKey.slice(0, 14);
  const keyHash = hashApiKey(fullKey);
  return { fullKey, keyPrefix, keyHash };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function verifyApiKeyHash(rawKey: string, storedHash: string): boolean {
  const computed = Buffer.from(hashApiKey(rawKey), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  if (computed.length !== stored.length) return false;
  return crypto.timingSafeEqual(computed, stored);
}

export function generateWebhookSigningSecret(): { secret: string; hint: string } {
  const secret = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
  return { secret, hint: `${secret.slice(0, 10)}...${secret.slice(-4)}` };
}

export function signWebhookPayload(payload: string, secret: string, timestamp: number): string {
  const signedContent = `${timestamp}.${payload}`;
  const digest = crypto.createHmac('sha256', secret).update(signedContent, 'utf8').digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

export function verifyMetaWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string
): boolean {
  if (!signatureHeader || !appSecret) return false;
  const match = /^sha256=([a-fA-F0-9]{64})$/.exec(signatureHeader.trim());
  if (!match) return false;
  const expected = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex');
  const a = Buffer.from(match[1], 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (normalized.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(normalized.replace('::ffff:', ''));
    }
    return false;
  }
  return true;
}

export async function validateSafeWebhookUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL syntax.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only HTTPS webhook endpoints are permitted.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, reason: 'Private or local hostnames are blocked.' };
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, reason: 'Private, loopback, or metadata IP addresses are blocked.' };
    }
    return { ok: true, url: parsed };
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) {
      return { ok: false, reason: 'Webhook hostname could not be resolved.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { ok: false, reason: 'Webhook hostname resolves to a restricted private network IP.' };
      }
    }
  } catch {
    // If DNS cannot resolve in an isolated offline test environment, reject non-public or unresolvable hosts cleanly
    return { ok: false, reason: 'Unable to verify public DNS resolution for webhook hostname.' };
  }

  return { ok: true, url: parsed };
}

// Sliding window in-memory rate limiter
const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(bucketKey: string, maxRequests = 60, windowMs = 60_000): {
  allowed: boolean;
  remaining: number;
  resetAt: number;
} {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = (rateBuckets.get(bucketKey) || []).filter((t) => t > cutoff);
  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] || now;
    return {
      allowed: false,
      remaining: 0,
      resetAt: oldest + windowMs,
    };
  }
  timestamps.push(now);
  rateBuckets.set(bucketKey, timestamps);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - timestamps.length),
    resetAt: now + windowMs,
  };
}

export function resetRateLimitsForTests(): void {
  rateBuckets.clear();
}
