import { getApps, initializeApp } from 'firebase/app';
import { getFunctions, httpsCallable } from 'firebase/functions';
import type { Functions } from 'firebase/functions';
import type { User } from 'firebase/auth';

export const BAKAYISE_PRODUCT_ID = 'bakayise-konnector';
export const BAKAYISE_CALLBACK_PATH = '/auth/bakayise/callback';
const CENTRAL_PROJECT_ID = 'bakayise-company';
const CENTRAL_ACCOUNT_URL = 'https://bakayise.com/account';
const CENTRAL_APP_NAME = 'bakayise-central-broker';
const PENDING_FLOW_KEY = 'konnector:bakayise-broker-flow';
const FLOW_TTL_MS = 30 * 60 * 1000;

export interface PendingBrokerFlow {
  state: string;
  mode: 'signin' | 'link';
  createdAt: number;
  expectedUid?: string;
}

function getCentralFunctions(): Functions {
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
  return getFunctions(centralApp, 'us-central1');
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
      (value.mode !== 'signin' && value.mode !== 'link') ||
      typeof value.createdAt !== 'number' ||
      (value.mode === 'link' && typeof value.expectedUid !== 'string')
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

function startCentralAccountUrl(state: string): URL {
  const url = new URL(CENTRAL_ACCOUNT_URL);
  url.searchParams.set('product', BAKAYISE_PRODUCT_ID);
  url.searchParams.set('state', state);
  return url;
}

export function beginBakayiseProductSignIn(): void {
  // Fail on this origin if central public Firebase configuration is missing.
  getCentralFunctions();
  const state = createState();
  savePendingFlow({ state, mode: 'signin', createdAt: Date.now() });
  window.location.assign(startCentralAccountUrl(state).toString());
}

function getSafeBrokerError(error: unknown, operation: 'sign-in' | 'link'): string {
  const value = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {};
  const code = typeof value.code === 'string' ? value.code.toLowerCase() : '';
  const message = typeof value.message === 'string' ? value.message.toLowerCase() : '';
  const details = value.details && typeof value.details === 'object' ? value.details as Record<string, unknown> : {};
  const detailCode = typeof details.code === 'string' ? details.code.toLowerCase() : '';

  if (
    detailCode.includes('setup') ||
    message.includes('setup-required') ||
    message.includes('setup required') ||
    code === 'functions/failed-precondition' ||
    code === 'functions/not-found'
  ) {
    return 'Bakayise account linking is not configured for Konnector yet. The central product integration record and cross-project IAM signing permission must be set up first. Your Konnector account was not changed.';
  }
  if (message.includes('public bakayise firebase web configuration') || message.includes('configured bakayise firebase app')) {
    return 'Add the public Firebase web configuration for bakayise-company to Konnector’s local environment, then rebuild. No credentials or account data were changed.';
  }
  if (code === 'functions/unauthenticated' || code === 'functions/permission-denied') {
    return operation === 'link'
      ? 'Bakayise could not verify the current Konnector account. Sign in and reauthenticate to that account, then try linking again.'
      : 'Bakayise could not complete this sign-in. Return to Konnector and try again.';
  }
  if (code === 'functions/deadline-exceeded' || code === 'functions/unavailable' || code === 'functions/network-request-failed') {
    return 'Bakayise could not be reached. Your Konnector account was not changed; try again later.';
  }
  return operation === 'link'
    ? 'Konnector could not start account linking. Your existing account and its data were left unchanged.'
    : 'Konnector could not complete Bakayise sign-in. Try again or use your existing Konnector sign-in method.';
}

export function safeBakayiseBrokerError(error: unknown, operation: 'sign-in' | 'link'): Error {
  return new Error(getSafeBrokerError(error, operation));
}

export async function startBakayiseProductLink(user: User): Promise<void> {
  const state = createState();
  const flow: PendingBrokerFlow = {
    state,
    mode: 'link',
    createdAt: Date.now(),
    expectedUid: user.uid,
  };
  savePendingFlow(flow);

  try {
    const legacyIdToken = await user.getIdToken(true);
    const startLink = httpsCallable<{ productId: string; legacyIdToken: string }, { linkCode: string }>(
      getCentralFunctions(),
      'startProductLink',
    );
    const result = await startLink({ productId: BAKAYISE_PRODUCT_ID, legacyIdToken });
    const linkCode = result.data?.linkCode;
    if (typeof linkCode !== 'string' || linkCode.length < 16 || linkCode.length > 4096) {
      throw new Error('The central account service returned an invalid link response.');
    }

    const accountUrl = startCentralAccountUrl(state);
    accountUrl.hash = `linkCode=${encodeURIComponent(linkCode)}`;
    window.location.assign(accountUrl.toString());
  } catch (error) {
    clearPendingBrokerFlow();
    throw safeBakayiseBrokerError(error, 'link');
  }
}

export async function exchangeBakayiseProductSignInCode(code: string): Promise<string> {
  const exchange = httpsCallable<{ productId: string; code: string }, { customToken: string }>(
    getCentralFunctions(),
    'exchangeProductSignIn',
  );
  const result = await exchange({ productId: BAKAYISE_PRODUCT_ID, code });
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
