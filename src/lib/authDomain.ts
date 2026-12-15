// Keep Google OAuth on Konnector's registered Firebase callback until the
// custom-host redirect URIs are added to its OAuth client in Cloud Console.
export function resolveKonnectorAuthDomain(_hostname: string, fallback = 'bakayise-konnector.firebaseapp.com'): string {
  return fallback;
}
