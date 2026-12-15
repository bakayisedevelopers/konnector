export const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface CustomerServiceWindowState {
  active: boolean;
  label: string;
  expiryLabel: string | null;
  expiresAt: Date | null;
}

/** Convert Firestore Timestamps, Dates, epoch seconds/milliseconds, and ISO strings. */
export function timestampToDate(value: unknown): Date | null {
  let millis: number | null = null;
  if (value instanceof Date) {
    millis = value.getTime();
  } else if (typeof value === 'number') {
    millis = Math.abs(value) < 1_000_000_000_000 ? value * 1000 : value;
  } else if (typeof value === 'string') {
    const normalized = value.trim();
    if (!normalized) return null;
    if (/^-?\d+(?:\.\d+)?$/.test(normalized)) {
      const numeric = Number(normalized);
      millis = Math.abs(numeric) < 1_000_000_000_000 ? numeric * 1000 : numeric;
    } else {
      const parsed = Date.parse(normalized);
      millis = Number.isFinite(parsed) ? parsed : null;
    }
  } else if (value && typeof value === 'object') {
    const timestamp = value as {
      toDate?: () => unknown;
      seconds?: unknown;
      nanoseconds?: unknown;
      _seconds?: unknown;
      _nanoseconds?: unknown;
    };
    if (typeof timestamp.toDate === 'function') {
      try {
        const date = timestamp.toDate();
        millis = date instanceof Date ? date.getTime() : null;
      } catch {
        return null;
      }
    } else {
      const secondsValue = timestamp.seconds ?? timestamp._seconds;
      const nanosValue = timestamp.nanoseconds ?? timestamp._nanoseconds ?? 0;
      const seconds = typeof secondsValue === 'number' ? secondsValue : Number(secondsValue);
      const nanos = typeof nanosValue === 'number' ? nanosValue : Number(nanosValue);
      if (Number.isFinite(seconds) && Number.isFinite(nanos)) millis = seconds * 1000 + nanos / 1_000_000;
    }
  }
  if (millis === null || !Number.isFinite(millis)) return null;
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatExactExpiry(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

export function formatCustomerServiceWindow(
  expiresAtValue: unknown,
  nowMillis = Date.now(),
): CustomerServiceWindowState {
  const expiresAt = timestampToDate(expiresAtValue);
  if (!expiresAt) {
    return { active: false, label: 'Closed — approved template required', expiryLabel: null, expiresAt: null };
  }
  const remainingMillis = expiresAt.getTime() - nowMillis;
  const expiryLabel = `${remainingMillis > 0 ? 'Expires' : 'Expired'} ${formatExactExpiry(expiresAt)}`;
  if (remainingMillis <= 0) {
    return { active: false, label: 'Closed — approved template required', expiryLabel, expiresAt };
  }
  const remainingMinutes = Math.ceil(remainingMillis / 60_000);
  const hours = Math.floor(remainingMinutes / 60);
  const minutes = remainingMinutes % 60;
  return {
    active: true,
    label: `Open — ${hours}h ${minutes}m remaining`,
    expiryLabel,
    expiresAt,
  };
}
