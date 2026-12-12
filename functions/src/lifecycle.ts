export const DEFAULT_RETENTION_DAYS = 365;
export const MIN_RETENTION_DAYS = 7;
export const MAX_RETENTION_DAYS = 3650;

export function normalizeRetentionDays(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < MIN_RETENTION_DAYS || value > MAX_RETENTION_DAYS) {
    return DEFAULT_RETENTION_DAYS;
  }
  return value;
}

export function retentionCutoff(now: Date, retentionDays: number): Date {
  const normalized = normalizeRetentionDays(retentionDays);
  return new Date(now.getTime() - normalized * 24 * 60 * 60 * 1000);
}

export function isRetentionDryRun(value: string | undefined): boolean {
  return value?.trim().toLowerCase() !== 'false';
}

/** Only return an object path when the URL is explicitly inside Konnector's bucket. */
export function storageObjectPathFromUrl(rawUrl: unknown, bucketName: string): string | null {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 4096 || !bucketName) return null;
  try {
    if (rawUrl.startsWith('gs://')) {
      const value = rawUrl.slice(5);
      const slash = value.indexOf('/');
      if (slash < 1 || value.slice(0, slash) !== bucketName) return null;
      const objectPath = decodeURIComponent(value.slice(slash + 1));
      return objectPath && !objectPath.startsWith('/') ? objectPath : null;
    }
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:') return null;
    if (url.hostname === 'firebasestorage.googleapis.com') {
      const match = /^\/v0\/b\/([^/]+)\/o\/(.+)$/.exec(url.pathname);
      if (!match || decodeURIComponent(match[1]) !== bucketName) return null;
      const objectPath = decodeURIComponent(match[2]);
      return objectPath || null;
    }
    if (url.hostname === 'storage.googleapis.com') {
      const match = /^\/([^/]+)\/(.+)$/.exec(url.pathname);
      if (!match || decodeURIComponent(match[1]) !== bucketName) return null;
      const objectPath = decodeURIComponent(match[2]);
      return objectPath || null;
    }
    return null;
  } catch {
    return null;
  }
}
