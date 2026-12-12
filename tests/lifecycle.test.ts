import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RETENTION_DAYS,
  isRetentionDryRun,
  normalizeRetentionDays,
  retentionCutoff,
  storageObjectPathFromUrl,
} from '../functions/src/lifecycle.js';

describe('retention and deletion helpers', () => {
  it('uses a bounded workspace retention preference and a safe default', () => {
    expect(normalizeRetentionDays(30)).toBe(30);
    expect(normalizeRetentionDays(7)).toBe(7);
    expect(normalizeRetentionDays(3650)).toBe(3650);
    expect(normalizeRetentionDays(6)).toBe(DEFAULT_RETENTION_DAYS);
    expect(normalizeRetentionDays('30')).toBe(DEFAULT_RETENTION_DAYS);
    expect(normalizeRetentionDays(3651)).toBe(DEFAULT_RETENTION_DAYS);
  });

  it('computes a deterministic cutoff from workspace preference', () => {
    const now = new Date('2026-12-11T00:00:00.000Z');
    expect(retentionCutoff(now, 7).toISOString()).toBe('2026-12-04T00:00:00.000Z');
  });

  it('defaults scheduled retention to dry-run and requires an explicit false value to enable deletes', () => {
    expect(isRetentionDryRun(undefined)).toBe(true);
    expect(isRetentionDryRun('true')).toBe(true);
    expect(isRetentionDryRun('false')).toBe(false);
    expect(isRetentionDryRun('FALSE')).toBe(false);
    expect(isRetentionDryRun('0')).toBe(true);
  });

  it('recognizes only object URLs in the configured Firebase bucket', () => {
    expect(storageObjectPathFromUrl('gs://konnector.appspot.com/messages/a.jpg', 'konnector.appspot.com'))
      .toBe('messages/a.jpg');
    expect(storageObjectPathFromUrl('https://firebasestorage.googleapis.com/v0/b/konnector.appspot.com/o/messages%2Fa.jpg?alt=media&token=secret', 'konnector.appspot.com'))
      .toBe('messages/a.jpg');
    expect(storageObjectPathFromUrl('https://storage.googleapis.com/konnector.appspot.com/messages/a.jpg', 'konnector.appspot.com'))
      .toBe('messages/a.jpg');
    expect(storageObjectPathFromUrl('https://storage.googleapis.com/other-bucket/messages/a.jpg', 'konnector.appspot.com'))
      .toBeNull();
    expect(storageObjectPathFromUrl('https://example.com/messages/a.jpg', 'konnector.appspot.com')).toBeNull();
    expect(storageObjectPathFromUrl('not a URL', 'konnector.appspot.com')).toBeNull();
  });
});
