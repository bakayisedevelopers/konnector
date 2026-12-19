import { getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  initializeAuth,
  sendEmailVerification,
  signInWithCustomToken,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { doc, getDoc, getFirestore, serverTimestamp, updateDoc } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import type { Functions } from 'firebase/functions';
import { productApp, auth as productAuth, db as productDb } from './firebase.ts';

export const BAKAYISE_PRODUCT_ID = 'bakayise-konnector';
export const BAKAYISE_CALLBACK_PATH = '/auth/bakayise/callback';
export const BAKAYISE_MIGRATION_CALLBACK_PATH = '/auth/bakayise/migration-callback';
const CENTRAL_PROJECT_ID = 'bakayise-company';
const CENTRAL_ACCOUNT_URL = 'https://bakayise.com/account';
const CENTRAL_APP_NAME = 'bakayise-central-broker';
const PRODUCT_FUNCTIONS_REGION = 'europe-west1';
const PENDING_FLOW_KEY = 'konnector:bakayise-broker-flow';
const CREDENTIAL_MIGRATION_HANDOFF_KEY = 'konnector:bakayise-credential-migration';
const CREDENTIAL_MIGRATION_COMPLETE_KEY = 'konnector:bakayise-credential-migration-complete';
const LINK_EXISTING_ACCOUNT_KEY = 'konnector:link-existing-account';
const CENTRAL_HANDOFF_SUPPRESSED_KEY = 'konnector:central-handoff-suppressed';
const FLOW_TTL_MS = 30 * 60 * 1000;
const CREDENTIAL_MIGRATION_TTL_MS = 20 * 60 * 1000;
const connectedProductSessions = new Set<string>();
const connectingProductSessions = new Map<string, Promise<BrokerConnectionResult>>();
const attemptedProductSessions = new Map<string, number>();
let centralAuthInstance: Auth | null = null;

export interface PendingBrokerFlow {
  state: string;
  mode: 'signin' | 'signup';
  createdAt: number;
  migration?: boolean;
  productUid?: string;
  switchAccount?: boolean;
  returnTo?: string;
}

export interface ProductSignInExchange {
  customToken?: string;
  centralCustomToken?: string;
  centralUid?: string;
  productUid?: string;
  linkRequired?: boolean;
  provisioningRequired?: boolean;
}

export interface BrokerConnectionResult {
  connected: boolean;
  needsBakayiseMigration?: boolean;
  verificationRequired?: boolean;
  warning: string;
}

function getCentralApp() {
  const config = {
    apiKey: import.meta.env.VITE_BAKAYISE_FIREBASE_API_KEY?.trim(),
    authDomain: import.meta.env.VITE_BAKAYISE_FIREBASE_AUTH_DOMAIN?.trim(),
    projectId: import.meta.env.VITE_BAKAYISE_FIREBASE_PROJECT_ID?.trim(),
    appId: import.meta.env.VITE_BAKAYISE_FIREBASE_APP_ID?.trim(),
    messagingSenderId: import.meta.env.VITE_BAKAYISE_FIREBASE_MESSAGING_SENDER_ID?.trim(),
    storageBucket: import.meta.env.VITE_BAKAYISE_FIREBASE_STORAGE_BUCKET?.trim(),
  };

  if (!config.apiKey || !config.authDomain || !config.appId || config.projectId !== CENTRAL_PROJECT_ID) {
    throw new Error('Bakayise account setup is unavailable. Add the public Bakayise Firebase web configuration for project bakayise-company, then rebuild Konnector.');
  }

  const existing = getApps().find((candidate) => candidate.name === CENTRAL_APP_NAME);
  const centralApp = existing || initializeApp(config, CENTRAL_APP_NAME);
  if (centralApp.options.projectId !== CENTRAL_PROJECT_ID || centralApp.options.appId !== config.appId) {
    throw new Error('The configured Bakayise Firebase app does not match project bakayise-company.');
  }
  return centralApp;
}

export function getBakayiseCentralAuth() {
  try {
    const centralApp = getCentralApp();
    if (centralAuthInstance?.app === centralApp) return centralAuthInstance;
    try {
      centralAuthInstance = initializeAuth(centralApp, {
        persistence: [browserLocalPersistence, browserSessionPersistence],
        popupRedirectResolver: browserPopupRedirectResolver,
      });
    } catch (error) {
      if ((error as { code?: string })?.code !== 'auth/already-initialized') throw error;
      centralAuthInstance = getAuth(centralApp);
    }
    return centralAuthInstance;
  } catch {
    return null;
  }
}

function getCentralFunctions(): Functions {
  return getFunctions(getCentralApp(), 'us-central1');
}

function getProductFunctions(): Functions {
  return getFunctions(productApp, PRODUCT_FUNCTIONS_REGION);
}

export function isBakayiseBrokerConfigured(): boolean {
  try {
    getCentralApp();
    return true;
  } catch {
    return false;
  }
}

function createState(): string {
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error('This browser cannot create a secure sign-in state. Open Konnector over HTTPS and try again.');
  }
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function savePendingFlow(flow: PendingBrokerFlow): void {
  try {
    window.sessionStorage.setItem(PENDING_FLOW_KEY, JSON.stringify(flow));
  } catch {
    throw new Error('Konnector could not securely preserve the sign-in request in this browser session. Check browser privacy settings and try again.');
  }
}

export function readPendingBrokerFlow(): PendingBrokerFlow | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_FLOW_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<PendingBrokerFlow>;
    if (
      typeof value.state !== 'string' ||
      !/^[a-f0-9]{64}$/.test(value.state) ||
      !['signin', 'signup'].includes(value.mode || '') ||
      typeof value.createdAt !== 'number' ||
      (value.migration !== undefined && typeof value.migration !== 'boolean') ||
      (value.productUid !== undefined && typeof value.productUid !== 'string') ||
      (value.switchAccount !== undefined && typeof value.switchAccount !== 'boolean') ||
      (value.returnTo !== undefined && (typeof value.returnTo !== 'string' || !value.returnTo.startsWith('/') || value.returnTo.startsWith('//')))
    ) return null;
    return value as PendingBrokerFlow;
  } catch {
    return null;
  }
}

export function clearPendingBrokerFlow(): void {
  try {
    window.sessionStorage.removeItem(PENDING_FLOW_KEY);
  } catch {
    // No sign-in token or authorization code is retained in this storage.
  }
}

function startCentralAccountUrl(state: string, intent: PendingBrokerFlow['mode'], migration: boolean, switchAccount = false): URL {
  const url = new URL(CENTRAL_ACCOUNT_URL);
  url.searchParams.set('product', BAKAYISE_PRODUCT_ID);
  url.searchParams.set('state', state);
  url.searchParams.set('origin', window.location.origin);
  url.searchParams.set('intent', intent);
  if (migration) url.searchParams.set('migration', '1');
  if (switchAccount) url.searchParams.set('switchAccount', '1');
  return url;
}

export function beginBakayiseProductSignIn(
  intent: PendingBrokerFlow['mode'] = 'signin',
  options: { migration?: boolean; switchAccount?: boolean } = {},
): void {
  getCentralFunctions();
  const state = createState();
  const migration = options.migration === true;
  const switchAccount = options.switchAccount === true && !migration;
  const productUid = migration ? productAuth.currentUser?.uid : undefined;
  if (migration && !productUid) throw new Error('Sign in to your existing Konnector account before starting its migration.');
  window.sessionStorage.removeItem(CENTRAL_HANDOFF_SUPPRESSED_KEY);
  const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  savePendingFlow({ state, mode: intent, createdAt: Date.now(), migration, switchAccount, ...(switchAccount ? { returnTo } : {}), ...(productUid ? { productUid } : {}) });
  window.location.assign(startCentralAccountUrl(state, intent, migration, switchAccount).toString());
}

export async function beginBakayiseHandoffFromCurrentCentralSession(): Promise<boolean> {
  const centralUser = getBakayiseCentralAuth()?.currentUser;
  if (!centralUser) return false;
  const state = createState();
  savePendingFlow({ state, mode: 'signin', createdAt: Date.now() });
  const result = await httpsCallable<
    { productId: string; state: string; origin: string; intent: 'signin' },
    { redirectUrl?: string }
  >(getCentralFunctions(), 'beginProductSignIn')({
    productId: BAKAYISE_PRODUCT_ID,
    state,
    origin: window.location.origin,
    intent: 'signin',
  });
  if (typeof result.data?.redirectUrl !== 'string') {
    clearPendingBrokerFlow();
    throw new Error('Bakayise did not return a Konnector sign-in handoff.');
  }
  window.location.assign(result.data.redirectUrl);
  return true;
}

export function shouldAutoResumeBakayiseSession(): boolean {
  try { return window.sessionStorage.getItem(CENTRAL_HANDOFF_SUPPRESSED_KEY) !== '1'; } catch { return false; }
}

export function suppressAutomaticBakayiseHandoff(): void {
  try { window.sessionStorage.setItem(CENTRAL_HANDOFF_SUPPRESSED_KEY, '1'); } catch { /* best effort */ }
}

function getSafeBrokerError(error: unknown): string {
  const value = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {};
  const code = typeof value.code === 'string' ? value.code.toLowerCase() : '';
  const message = typeof value.message === 'string' ? value.message.toLowerCase() : '';
  const details = value.details && typeof value.details === 'object' ? value.details as Record<string, unknown> : {};
  const detailCode = typeof details.code === 'string' ? details.code.toLowerCase() : '';

  if (message.includes('verify the email on your existing konnector account')) {
    return 'Verify the email on your existing Konnector account before connecting it to Bakayise. Your Konnector sign-in remains active.';
  }
  if (message.includes('not connected to an existing account for this product')) {
    return 'This Bakayise account is not connected to an existing Konnector account yet. Sign in to Konnector with its current method first; Bakayise will connect the same profile and workspace access.';
  }
  if (message.includes('same email address')) {
    return 'The signed-in Konnector and Bakayise accounts must use the same verified email. No account mapping was changed.';
  }
  if (message.includes('sign in to the product and bakayise again')) {
    return 'Sign in to both Konnector and Bakayise again, then retry connecting the existing account.';
  }
  if (code === 'functions/already-exists') {
    return 'This Konnector account has a conflicting Bakayise link. No account or workspace data was changed. Contact support to review the link.';
  }
  if (message.includes('token signing access is not configured')) {
    return 'Bakayise has not finished configuring Konnector’s secure sign-in handoff. Your Konnector account remains available.';
  }
  if (code === 'functions/not-found') {
    return 'A required Bakayise account endpoint is not deployed yet. Your Konnector account remains available.';
  }
  if (
    detailCode.includes('setup') ||
    message.includes('setup-required') ||
    message.includes('setup required') ||
    code === 'functions/failed-precondition'
  ) {
    return 'Shared account access is not configured for Konnector yet. Your Konnector account remains available.';
  }
  if (message.includes('public bakayise firebase web configuration') || message.includes('configured bakayise firebase app')) {
    return 'Add the public Firebase web configuration for bakayise-company to Konnector’s local environment, then rebuild. No credentials or account data were changed.';
  }
  if (code === 'functions/unauthenticated' || code === 'functions/permission-denied') {
    return 'Your shared account could not be handed back to Konnector. Return to Konnector and try again.';
  }
  if (code === 'functions/deadline-exceeded' || code === 'functions/unavailable' || code === 'functions/network-request-failed') {
    return 'Bakayise could not be reached. Your Konnector account was not changed; try again later.';
  }
  return 'Konnector could not complete shared account access. Try again or use your existing product account.';
}

export function safeBakayiseBrokerError(error: unknown): Error {
  return new Error(getSafeBrokerError(error));
}

export async function getBakayiseAccountProfile(uid: string): Promise<Record<string, unknown> | null> {
  const centralAuth = getBakayiseCentralAuth();
  if (!centralAuth || centralAuth.currentUser?.uid !== uid) return null;
  const snapshot = await getDoc(doc(getFirestore(centralAuth.app), 'accounts', uid));
  return snapshot.exists() ? snapshot.data() : null;
}

export async function getBakayiseIdentity(user: User | null): Promise<{
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
} | null> {
  if (!user) return null;
  const { claims } = await user.getIdTokenResult();
  if (typeof claims.bakayiseUid !== 'string' || !claims.bakayiseUid) return null;
  return {
    uid: claims.bakayiseUid,
    displayName: typeof claims.bakayiseDisplayName === 'string' ? claims.bakayiseDisplayName : '',
    email: typeof claims.bakayiseEmail === 'string' ? claims.bakayiseEmail : '',
    photoURL: typeof claims.bakayisePhotoURL === 'string' ? claims.bakayisePhotoURL : '',
  };
}

async function sendProductEmailVerification(user: User): Promise<BrokerConnectionResult> {
  if (!user.email) return { connected: false, verificationRequired: true, warning: 'This Konnector account has no email address to verify.' };
  try {
    await sendEmailVerification(user);
    return {
      connected: false,
      verificationRequired: true,
      warning: `We sent a verification email to ${user.email}. Verify it, return here, then select “I’ve verified”.`,
    };
  } catch (error) {
    const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'unknown';
    return {
      connected: false,
      verificationRequired: true,
      warning: `We could not send a verification email (${code}). Use Resend email to try again.`,
    };
  }
}

export async function refreshProductEmailVerification(user: User): Promise<boolean> {
  await user.reload();
  await user.getIdToken(true);
  return user.emailVerified;
}

export async function persistBakayiseIdentityClaims(productUser: User, centralUid: string): Promise<void> {
  const centralAuth = getBakayiseCentralAuth();
  if (!centralAuth?.currentUser || centralAuth.currentUser.uid !== centralUid || !productUser.uid) {
    throw new Error('The shared account session is not ready. Sign in again through Bakayise.');
  }
  const centralIdToken = await centralAuth.currentUser.getIdToken(true);
  const response = await httpsCallable<{ centralIdToken: string }, { productUid?: string; centralUid?: string }>(
    getProductFunctions(),
    'syncBakayiseIdentityClaims',
  )({ centralIdToken });
  if (response.data?.productUid !== productUser.uid || response.data?.centralUid !== centralUid) {
    throw new Error('The account connection could not be verified.');
  }

  await productUser.reload();
  await productUser.getIdToken(true);
  const claims = (await productUser.getIdTokenResult()).claims;
  if (claims.bakayiseUid !== centralUid) throw new Error('The Konnector session is not connected to the shared account.');

  if (!productDb) return;
  const displayName = typeof claims.bakayiseDisplayName === 'string' ? claims.bakayiseDisplayName.trim() : '';
  const email = typeof claims.bakayiseEmail === 'string' ? claims.bakayiseEmail.trim() : '';
  if (displayName) {
    const userRef = doc(productDb, 'users', productUser.uid);
    const profile = await getDoc(userRef);
    if (profile.exists() && profile.data().displayName !== displayName) {
      await updateDoc(userRef, { displayName: displayName.slice(0, 120), updatedAt: serverTimestamp() });
    }
  }
  if (email) {
    const privateRef = doc(productDb, 'users', productUser.uid, 'private', 'profile');
    const privateProfile = await getDoc(privateRef);
    if (privateProfile.exists() && privateProfile.data().email !== email) {
      await updateDoc(privateRef, { email: email.slice(0, 254), updatedAt: serverTimestamp() });
    }
  }
  connectedProductSessions.add(productUser.uid);
}

export async function autoConnectBakayiseIdentity({ user, interactive = false, force = false }: {
  user: User;
  interactive?: boolean;
  force?: boolean;
}): Promise<BrokerConnectionResult> {
  if (!user?.uid) return { connected: false, warning: '' };
  const activeConnection = connectingProductSessions.get(user.uid);
  if (activeConnection) {
    if (!interactive) return activeConnection;
    // The auth-state listener may start a silent connection before an
    // explicit legacy-account sign-in finishes. If that attempt did not link
    // the account, retry now with the interactive migration context.
    return activeConnection.catch(() => null).then((result) =>
      result?.connected || result?.verificationRequired || result?.warning
        ? result
        : autoConnectBakayiseIdentity({ user, interactive, force: true }),
    );
  }
  if (connectedProductSessions.has(user.uid) && !force) return { connected: true, warning: '' };
  const now = Date.now();
  if (!interactive && !force && now - (attemptedProductSessions.get(user.uid) || 0) < 10_000) {
    return { connected: false, warning: '' };
  }
  attemptedProductSessions.set(user.uid, now);

  const task = (async (): Promise<BrokerConnectionResult> => {
    try {
      const tokenResult = await user.getIdTokenResult(true);
      const linkedCentralUid = typeof tokenResult.claims.bakayiseUid === 'string' ? tokenResult.claims.bakayiseUid : '';
      const centralAuth = getBakayiseCentralAuth();
      const centralUser = centralAuth?.currentUser || null;
      if (!linkedCentralUid && !centralUser) {
        return { connected: false, needsBakayiseMigration: true, warning: '' };
      }

      const isGoogleVerified = tokenResult.claims.firebase?.sign_in_provider === 'google.com';
      if (!linkedCentralUid && !user.emailVerified && !isGoogleVerified) {
        return interactive ? sendProductEmailVerification(user) : { connected: false, warning: '' };
      }

      if (linkedCentralUid && centralUser && centralUser.uid !== linkedCentralUid) {
        return {
          connected: false,
          warning: interactive ? 'This Konnector session and Bakayise session belong to different accounts. No account or workspace was changed. Sign in with the matching Bakayise account.' : '',
        };
      }
      if (!linkedCentralUid && centralUser && user.email?.trim().toLowerCase() !== centralUser.email?.trim().toLowerCase()) {
        return {
          connected: false,
          warning: interactive ? 'Your Konnector and Bakayise accounts use different email addresses. No account or workspace was changed.' : '',
        };
      }

      let allowLegacyAccountRemap = false;
      if (!linkedCentralUid && interactive && centralUser) {
        try {
          const pendingLink = JSON.parse(window.sessionStorage.getItem(LINK_EXISTING_ACCOUNT_KEY) || 'null') as {
            centralUid?: string;
            createdAt?: number;
          } | null;
          const age = Date.now() - Number(pendingLink?.createdAt || 0);
          allowLegacyAccountRemap = pendingLink?.centralUid === centralUser.uid
            && Number.isFinite(age) && age >= 0 && age <= 15 * 60 * 1000;
          if (pendingLink && !allowLegacyAccountRemap) window.sessionStorage.removeItem(LINK_EXISTING_ACCOUNT_KEY);
        } catch {
          window.sessionStorage.removeItem(LINK_EXISTING_ACCOUNT_KEY);
        }
      }

      const productIdToken = await user.getIdToken(true);
      const callableName = linkedCentralUid ? 'connectAuthenticatedProductSession' : 'linkAuthenticatedProductAccount';
      const result = await httpsCallable<
        { productId: string; productIdToken: string; allowLegacyAccountRemap?: boolean },
        ProductSignInExchange & { connected?: boolean; reason?: string }
      >(getCentralFunctions(), callableName)({
        productId: BAKAYISE_PRODUCT_ID,
        productIdToken,
        ...(allowLegacyAccountRemap ? { allowLegacyAccountRemap: true } : {}),
      });
      if (result.data?.connected === false && result.data.reason === 'verified-email-required') {
        return interactive ? sendProductEmailVerification(user) : { connected: false, warning: '' };
      }
      if (!result.data?.centralUid || !result.data.centralCustomToken || !result.data.customToken) {
        if (result.data?.connected) return { connected: true, warning: '' };
        return {
          connected: false,
          warning: interactive ? 'Konnector signed you in, but Bakayise could not complete the account connection. Retry the connection from your account settings.' : '',
        };
      }
      if (result.data.productUid !== user.uid || (linkedCentralUid && result.data.centralUid !== linkedCentralUid)) {
        throw new Error('The broker returned a different Konnector or Bakayise account.');
      }
      const centralCredential = await signInWithCustomToken(centralAuth!, result.data.centralCustomToken);
      if (centralCredential.user.uid !== result.data.centralUid) throw new Error('The broker returned a different Bakayise account.');
      if (productAuth.currentUser?.uid !== user.uid) return { connected: false, warning: '' };
      const productCredential = await signInWithCustomToken(productAuth, result.data.customToken);
      if (productCredential.user.uid !== user.uid) throw new Error('The broker returned a different Konnector account.');
      await persistBakayiseIdentityClaims(productCredential.user, result.data.centralUid);
      window.sessionStorage.removeItem(LINK_EXISTING_ACCOUNT_KEY);
      return { connected: true, warning: '' };
    } catch (error) {
      if (!interactive) return { connected: false, warning: '' };
      return { connected: false, warning: safeBakayiseBrokerError(error).message };
    }
  })().finally(() => connectingProductSessions.delete(user.uid));

  connectingProductSessions.set(user.uid, task);
  return task;
}

export async function signOutBakayiseIdentity(): Promise<void> {
  try {
    window.sessionStorage.setItem(CENTRAL_HANDOFF_SUPPRESSED_KEY, '1');
    const centralAuth = getBakayiseCentralAuth();
    if (centralAuth) await signOut(centralAuth);
  } catch {
    // Product sign-out must still work if the central project is not configured.
  }
}

export async function exchangeBakayiseProductSignInCode(code: string, existingProductIdToken = ''): Promise<ProductSignInExchange> {
  const exchange = httpsCallable<
    { productId: string; code: string; existingProductIdToken?: string },
    ProductSignInExchange
  >(getCentralFunctions(), 'exchangeProductSignIn');
  const result = await exchange({ productId: BAKAYISE_PRODUCT_ID, code, ...(existingProductIdToken ? { existingProductIdToken } : {}) });
  return result.data || {};
}

export async function finalizeBakayiseProductAccountLink(productIdToken: string): Promise<ProductSignInExchange & { connected?: boolean }> {
  if (!productIdToken || productIdToken.length > 10000) {
    throw new Error('Sign in to the Konnector session again, then retry the account connection.');
  }
  const link = httpsCallable<
    { productId: string; productIdToken: string },
    ProductSignInExchange & { connected?: boolean }
  >(getCentralFunctions(), 'linkAuthenticatedProductAccount');
  const result = await link({ productId: BAKAYISE_PRODUCT_ID, productIdToken });
  return result.data || {};
}

export async function getPendingMigrationRequired(uid: string): Promise<boolean> {
  const profile = await getBakayiseAccountProfile(uid);
  return profile?.credentialMigrationStatus === 'password-required';
}

export async function beginBakayiseCredentialMigration(): Promise<void> {
  const centralAuth = getBakayiseCentralAuth();
  const centralUser = centralAuth?.currentUser;
  if (!centralUser) throw new Error('Your Bakayise account session is not available. Sign in to Konnector again, then retry.');
  const state = createState();
  const handoff = {
    state,
    uid: centralUser.uid,
    origin: window.location.origin,
    returnTo: `${window.location.pathname}${window.location.search}${window.location.hash}`,
    createdAt: Date.now(),
  };
  window.sessionStorage.setItem(CREDENTIAL_MIGRATION_HANDOFF_KEY, JSON.stringify(handoff));
  try {
    const result = await httpsCallable<
      { productId: string; state: string; origin: string },
      { redirectUrl?: string }
    >(getCentralFunctions(), 'beginBakayiseCredentialMigration')({
      productId: BAKAYISE_PRODUCT_ID,
      state,
      origin: handoff.origin,
    });
    if (typeof result.data?.redirectUrl !== 'string') throw new Error('Bakayise could not start password setup. Please try again.');
    window.location.assign(result.data.redirectUrl);
  } catch (error) {
    window.sessionStorage.removeItem(CREDENTIAL_MIGRATION_HANDOFF_KEY);
    throw error;
  }
}

export async function completeBakayiseCredentialMigrationCallback(returnedState: string | null): Promise<string> {
  const centralAuth = getBakayiseCentralAuth();
  if (!centralAuth) throw new Error('Bakayise account access is not configured for this Konnector build.');
  let handoff: { state?: string; uid?: string; origin?: string; returnTo?: string; createdAt?: number } | null = null;
  try { handoff = JSON.parse(window.sessionStorage.getItem(CREDENTIAL_MIGRATION_HANDOFF_KEY) || 'null'); } catch { handoff = null; }
  const age = Date.now() - Number(handoff?.createdAt || 0);
  if (!handoff?.state || !returnedState || handoff.state !== returnedState
    || handoff.origin !== window.location.origin || !Number.isFinite(age) || age < 0 || age > CREDENTIAL_MIGRATION_TTL_MS) {
    throw new Error('The password setup return could not be verified. Sign in again and retry.');
  }
  await centralAuth.authStateReady();
  if (centralAuth.currentUser?.uid !== handoff.uid) {
    throw new Error('The Bakayise account changed during password setup. Sign in again and retry.');
  }
  const profile = await getBakayiseAccountProfile(handoff.uid || '');
  if (profile?.credentialMigrationStatus !== 'complete') {
    throw new Error('Bakayise has not confirmed the password update yet. Please retry the password setup.');
  }
  const rawReturnTo = typeof handoff.returnTo === 'string' ? handoff.returnTo : '/';
  const safeReturnTo = rawReturnTo.startsWith('/') && !rawReturnTo.startsWith('//') ? rawReturnTo : '/';
  window.sessionStorage.removeItem(CREDENTIAL_MIGRATION_HANDOFF_KEY);
  window.sessionStorage.setItem(CREDENTIAL_MIGRATION_COMPLETE_KEY, JSON.stringify({ uid: handoff.uid, completedAt: Date.now() }));
  return safeReturnTo;
}

export function consumeBakayiseCredentialMigrationCompletion(): boolean {
  try {
    const value = window.sessionStorage.getItem(CREDENTIAL_MIGRATION_COMPLETE_KEY);
    if (!value) return false;
    window.sessionStorage.removeItem(CREDENTIAL_MIGRATION_COMPLETE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function markExistingAccountLinkRequired(centralUid: string): void {
  if (!centralUid) return;
  try {
    window.sessionStorage.setItem(LINK_EXISTING_ACCOUNT_KEY, JSON.stringify({ centralUid, createdAt: Date.now() }));
  } catch { /* best effort */ }
}

export function removeBrokerCallbackParameters(): void {
  const cleanUrl = new URL(window.location.href);
  cleanUrl.search = '';
  cleanUrl.hash = '';
  window.history.replaceState(window.history.state, '', `${cleanUrl.pathname}`);
}

export function returnToProductHome(path = '/'): void {
  const safePath = path.startsWith('/') && !path.startsWith('//') ? path : '/';
  window.history.replaceState(window.history.state, '', safePath);
}

export function brokerStateIsUsable(flow: PendingBrokerFlow): boolean {
  return Date.now() - flow.createdAt >= 0 && Date.now() - flow.createdAt <= FLOW_TTL_MS;
}

export function getBrokerCallbackState(): string | null {
  return new URL(window.location.href).searchParams.get('state');
}

export function getBrokerCallbackCode(): string | null {
  return new URL(window.location.href).searchParams.get('code');
}

export function getBrokerCallbackError(): string | null {
  return new URL(window.location.href).searchParams.get('error');
}

export function brokerProductMatchesCallback(): boolean {
  const product = new URL(window.location.href).searchParams.get('product');
  return product === null || product === BAKAYISE_PRODUCT_ID;
}

export function brokerCallbackErrorMessage(): string {
  return 'Shared account access was cancelled or could not be completed. Your Konnector data was not changed.';
}
