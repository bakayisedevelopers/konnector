import { getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  sendEmailVerification,
  setPersistence,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type AuthCredential,
} from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';
import type { Functions } from 'firebase/functions';

export const BAKAYISE_PRODUCT_ID = 'bakayise-konnector';
export const BAKAYISE_CALLBACK_PATH = '/auth/bakayise/callback';
const CENTRAL_PROJECT_ID = 'bakayise-company';
const CENTRAL_ACCOUNT_URL = 'https://bakayise.com/account';
const CENTRAL_APP_NAME = 'bakayise-central-broker';
const PENDING_FLOW_KEY = 'konnector:bakayise-broker-flow';
const FLOW_TTL_MS = 30 * 60 * 1000;

export interface PendingBrokerFlow {
  state: string;
  mode: 'signin' | 'signup';
  createdAt: number;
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

function getCentralFunctions(): Functions {
  return getFunctions(getCentralApp(), 'us-central1');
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
      typeof value.createdAt !== 'number'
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

function startCentralAccountUrl(state: string, intent: PendingBrokerFlow['mode']): URL {
  const url = new URL(CENTRAL_ACCOUNT_URL);
  url.searchParams.set('product', BAKAYISE_PRODUCT_ID);
  url.searchParams.set('state', state);
  url.searchParams.set('origin', window.location.origin);
  url.searchParams.set('intent', intent);
  return url;
}

export function beginBakayiseProductSignIn(intent: PendingBrokerFlow['mode'] = 'signin'): void {
  // Fail on this origin if central public Firebase configuration is missing.
  getCentralFunctions();
  const state = createState();
  savePendingFlow({ state, mode: intent, createdAt: Date.now() });
  window.location.assign(startCentralAccountUrl(state, intent).toString());
}

function getSafeBrokerError(error: unknown): string {
  const value = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {};
  const code = typeof value.code === 'string' ? value.code.toLowerCase() : '';
  const message = typeof value.message === 'string' ? value.message.toLowerCase() : '';
  const details = value.details && typeof value.details === 'object' ? value.details as Record<string, unknown> : {};
  const detailCode = typeof details.code === 'string' ? details.code.toLowerCase() : '';

  if (message.includes('not connected to an existing account for this product')) {
    return 'This Bakayise account is not connected to an existing Konnector account yet. Sign in to Konnector with its current method first; Bakayise will connect it automatically. If you are new to Konnector, choose Create account.';
  }
  if (
    detailCode.includes('setup') ||
    message.includes('setup-required') ||
    message.includes('setup required') ||
    code === 'functions/failed-precondition' ||
    code === 'functions/not-found'
  ) {
    return 'Bakayise sign-in is not configured for Konnector yet. Your Konnector account remains available.';
  }
  if (message.includes('public bakayise firebase web configuration') || message.includes('configured bakayise firebase app')) {
    return 'Add the public Firebase web configuration for bakayise-company to Konnector’s local environment, then rebuild. No credentials or account data were changed.';
  }
  if (code === 'functions/unauthenticated' || code === 'functions/permission-denied') {
    return 'Bakayise could not complete this sign-in. Return to Konnector and try again.';
  }
  if (code === 'functions/deadline-exceeded' || code === 'functions/unavailable' || code === 'functions/network-request-failed') {
    return 'Bakayise could not be reached. Your Konnector account was not changed; try again later.';
  }
  return 'Konnector could not complete Bakayise sign-in. Try again or use your existing Konnector sign-in method.';
}

export function safeBakayiseBrokerError(error: unknown): Error {
  return new Error(getSafeBrokerError(error));
}

function getConnectionWarning(error: unknown): string {
  const code = String((error as { code?: unknown })?.code || '');
  if (code === 'auth/email-already-in-use' || code === 'auth/account-exists-with-different-credential') {
    return 'Your Konnector sign-in worked, but this email already uses a different Bakayise sign-in method or password. The Konnector account remains available; use the existing Bakayise method to connect it.';
  }
  if (code === 'functions/already-exists') {
    return 'Your Konnector sign-in worked, but this account is already connected to a different Bakayise identity. No data was changed. Contact support to resolve it.';
  }
  return 'Your Konnector sign-in worked. Bakayise could not connect the account yet; it will retry the next time you sign in.';
}

export async function autoConnectBakayiseIdentity({ user, email = '', password = '', googleCredential = null }: {
  user: import('firebase/auth').User;
  email?: string;
  password?: string;
  googleCredential?: AuthCredential | null;
}): Promise<{ connected: boolean; warning: string }> {
  try {
    const centralApp = getCentralApp();
    const centralAuth = getAuth(centralApp);
    await setPersistence(centralAuth, browserLocalPersistence);
    if (googleCredential) {
      await signInWithCredential(centralAuth, googleCredential);
    } else {
      if (!email.trim() || !password) throw new Error('The current sign-in credential is unavailable.');
      try {
        await signInWithEmailAndPassword(centralAuth, email.trim(), password);
      } catch (signInError) {
        if (!['auth/user-not-found', 'auth/invalid-credential'].includes(String((signInError as { code?: unknown })?.code || ''))) throw signInError;
        const created = await createUserWithEmailAndPassword(centralAuth, email.trim(), password);
        if (user.displayName?.trim()) await updateProfile(created.user, { displayName: user.displayName.trim() });
        await sendEmailVerification(created.user).catch(() => null);
      }
    }
    const centralUser = centralAuth.currentUser;
    if (!centralUser?.email || centralUser.email.trim().toLowerCase() !== String(user.email || '').trim().toLowerCase()) {
      throw new Error('The signed-in Konnector and Bakayise accounts do not match.');
    }
    const productIdToken = await user.getIdToken(true);
    await httpsCallable(getCentralFunctions(), 'linkAuthenticatedProductAccount')({
      productId: BAKAYISE_PRODUCT_ID,
      productIdToken,
    });
    return { connected: true, warning: '' };
  } catch (error) {
    // The Firebase error may contain provider metadata. Return a generic status
    // to the UI without logging credentials or account details.
    return { connected: false, warning: getConnectionWarning(error) };
  }
}

export async function signOutBakayiseIdentity(): Promise<void> {
  try {
    await signOut(getAuth(getCentralApp()));
  } catch {
    // Product sign-out must still work if the central project is not configured.
  }
}

export async function exchangeBakayiseProductSignInCode(code: string, existingProductIdToken = ''): Promise<string> {
  const exchange = httpsCallable<{ productId: string; code: string; existingProductIdToken?: string }, { customToken: string }>(
    getCentralFunctions(),
    'exchangeProductSignIn',
  );
  const result = await exchange({ productId: BAKAYISE_PRODUCT_ID, code, ...(existingProductIdToken ? { existingProductIdToken } : {}) });
  const customToken = result.data?.customToken;
  if (typeof customToken !== 'string' || customToken.length < 32) {
    throw new Error('The central account service returned an invalid sign-in response.');
  }
  return customToken;
}

export function removeBrokerCallbackParameters(): void {
  const cleanUrl = new URL(window.location.href);
  cleanUrl.search = '';
  cleanUrl.hash = '';
  window.history.replaceState(window.history.state, '', `${cleanUrl.pathname}`);
}

export function returnToProductHome(): void {
  window.history.replaceState(window.history.state, '', '/');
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
  return 'Bakayise sign-in was cancelled or could not be completed. Your Konnector data was not changed.';
}
