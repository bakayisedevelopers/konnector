import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

const CENTRAL_PROJECT_ID = 'bakayise-company';
const CENTRAL_VERIFIER_APP_NAME = 'bakayise-central-token-verifier';
const centralVerifierApp = getApps().find((app) => app.name === CENTRAL_VERIFIER_APP_NAME)
  || initializeApp({ projectId: CENTRAL_PROJECT_ID }, CENTRAL_VERIFIER_APP_NAME);

const allowedOrigins = [
  'https://konnector.bakayise.com',
  'https://admin.konnector.bakayise.com',
  'https://bakayise-konnector.web.app',
  'https://bakayise-konnector-admin.web.app',
];

export const syncBakayiseIdentityClaims = onCall({ region: 'europe-west1', cors: allowedOrigins }, async (request) => {
  const productUid = request.auth?.uid;
  const expectedCentralUid = typeof request.auth?.token?.bakayiseUid === 'string'
    ? request.auth.token.bakayiseUid : '';
  const centralIdToken = typeof request.data?.centralIdToken === 'string'
    ? request.data.centralIdToken : '';
  if (!productUid || !expectedCentralUid || !centralIdToken || centralIdToken.length > 10000) {
    throw new HttpsError('permission-denied', 'A valid Bakayise account session is required.');
  }

  let centralIdentity: {
    uid: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };
  try {
    centralIdentity = await getAuth(centralVerifierApp).verifyIdToken(centralIdToken);
  } catch {
    throw new HttpsError('permission-denied', 'The Bakayise account session could not be verified.');
  }

  const centralEmail = String(centralIdentity.email || '').trim();
  const productEmail = String(request.auth?.token?.bakayiseEmail || request.auth?.token?.email || '').trim();
  if (centralIdentity.uid !== expectedCentralUid || centralIdentity.email_verified !== true
    || !centralEmail || centralEmail.toLowerCase() !== productEmail.toLowerCase()) {
    throw new HttpsError('permission-denied', 'The Konnector and Bakayise sessions do not match.');
  }

  const auth = getAuth();
  const productUser = await auth.getUser(productUid);
  if (productUser.email && productUser.email.trim().toLowerCase() !== centralEmail.toLowerCase()) {
    throw new HttpsError('permission-denied', 'The Konnector and Bakayise account emails do not match.');
  }
  // The shared profile owns the email address. Product Auth keeps only the
  // Firebase session identity and its verified status; do not copy the email
  // into the product Authentication record.
  if (!productUser.emailVerified) await auth.updateUser(productUid, { emailVerified: true });
  await auth.setCustomUserClaims(productUid, {
    ...(productUser.customClaims || {}),
    bakayiseUid: centralIdentity.uid,
    bakayiseIdentityVersion: 1,
    bakayiseEmailVerified: true,
    bakayiseDisplayName: typeof centralIdentity.name === 'string' ? centralIdentity.name : '',
    bakayiseEmail: centralEmail,
    bakayiseEmailLowercase: centralEmail.toLowerCase(),
    bakayisePhotoURL: typeof centralIdentity.picture === 'string' ? centralIdentity.picture : '',
  });

  return { connected: true, productUid, centralUid: centralIdentity.uid };
});
