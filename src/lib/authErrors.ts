export function getFriendlyFirebaseAuthError(error: unknown, fallback: string): string {
  const value = error && typeof error === 'object' ? error as {
    code?: unknown;
    message?: unknown;
    customData?: { serverResponse?: unknown };
  } : {};
  const code = typeof value.code === 'string' ? value.code : '';
  const detail = [value.message, value.customData?.serverResponse]
    .filter((part): part is string => typeof part === 'string')
    .join(' ');
  if (code === 'auth/internal-error' && detail.includes('DB_TIMEOUT')) {
    return 'Sign-in storage timed out in this browser. Close other Konnector tabs, refresh this page, and try again. Your account is unchanged.';
  }
  return typeof value.message === 'string' && value.message ? value.message : fallback;
}
