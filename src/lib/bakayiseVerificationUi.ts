type VerificationUser = {
  email: string | null;
  emailVerified: boolean;
  providerData: Array<{ providerId: string }>;
} | null | undefined;

export function needsLegacyAccountEmailVerification(user: VerificationUser, hasBakayiseIdentity: boolean) {
  if (!user || !user.email || hasBakayiseIdentity || user.emailVerified) return false;
  return user.providerData.every((provider) => provider.providerId !== 'google.com');
}
