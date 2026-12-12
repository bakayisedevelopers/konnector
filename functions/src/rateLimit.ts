import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';

export interface RateLimitConfig {
  workspacePerMinute: number;
  workspacePerHour: number;
  keyPerMinute: number;
  keyPerHour: number;
  endpointPerMinute: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  workspacePerMinute: 120,
  workspacePerHour: 3000,
  keyPerMinute: 30,
  keyPerHour: 600,
  endpointPerMinute: 30,
};

const PLAN_LIMITS: Record<string, RateLimitConfig> = {
  free: DEFAULT_RATE_LIMITS,
  starter: { workspacePerMinute: 300, workspacePerHour: 10000, keyPerMinute: 60, keyPerHour: 2400, endpointPerMinute: 60 },
  growth: { workspacePerMinute: 900, workspacePerHour: 30000, keyPerMinute: 180, keyPerHour: 7200, endpointPerMinute: 180 },
  enterprise: { workspacePerMinute: 3000, workspacePerHour: 100000, keyPerMinute: 600, keyPerHour: 24000, endpointPerMinute: 600 },
};

export function rateLimitsForPlan(value: unknown): RateLimitConfig {
  const plan = typeof value === 'string' ? value.toLowerCase() : 'free';
  return PLAN_LIMITS[plan] || DEFAULT_RATE_LIMITS;
}

function counterId(scope: string, period: string, window: number): string {
  return createHash('sha256').update(`${scope}:${period}:${window}`).digest('hex');
}

/** Firestore transaction backed counters are atomic across Functions instances. */
export async function consumeApiQuota(
  firestore: Firestore,
  input: { workspaceId: string; keyId: string; endpoint: string; plan?: unknown; now?: number; limits?: RateLimitConfig },
): Promise<RateLimitResult> {
  const now = input.now ?? Date.now();
  const limits = input.limits || rateLimitsForPlan(input.plan);
  const minuteWindow = Math.floor(now / 60_000);
  const hourWindow = Math.floor(now / 3_600_000);
  const scopes = [
    { id: `workspace:${input.workspaceId}`, minute: limits.workspacePerMinute, hour: limits.workspacePerHour },
    { id: `key:${input.keyId}`, minute: limits.keyPerMinute, hour: limits.keyPerHour },
    { id: `endpoint:${input.workspaceId}:${input.endpoint}`, minute: limits.endpointPerMinute, hour: Number.MAX_SAFE_INTEGER },
  ];
  const refs = scopes.flatMap((scope) => [
    firestore.doc(`api_rate_limits/${counterId(scope.id, 'm', minuteWindow)}`),
    ...(scope.hour === Number.MAX_SAFE_INTEGER ? [] : [firestore.doc(`api_rate_limits/${counterId(scope.id, 'h', hourWindow)}`)]),
  ]);
  const limitsForRefs = scopes.flatMap((scope) => [
    { limit: scope.minute, reset: (minuteWindow + 1) * 60_000 },
    ...(scope.hour === Number.MAX_SAFE_INTEGER ? [] : [{ limit: scope.hour, reset: (hourWindow + 1) * 3_600_000 }]),
  ]);
  return firestore.runTransaction(async (transaction) => {
    const snapshots = await transaction.getAll(...refs);
    const counts = snapshots.map((snap) => Number(snap.get('count') || 0));
    const over = counts.findIndex((count, index) => count >= limitsForRefs[index].limit);
    if (over >= 0) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((limitsForRefs[over].reset - now) / 1000)), remaining: 0 };
    }
    snapshots.forEach((snapshot, index) => {
      transaction.set(refs[index], {
        count: counts[index] + 1,
        expiresAt: new Date(limitsForRefs[index].reset + 86_400_000),
        updatedAt: new Date(now),
      }, { merge: true });
    });
    return { allowed: true, retryAfterSeconds: 0, remaining: Math.min(...limitsForRefs.map((limit, index) => limit.limit - counts[index] - 1)) };
  });
}
