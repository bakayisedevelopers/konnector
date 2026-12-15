import React, { useEffect, useRef, useState } from 'react';
import { signInWithCustomToken, signOut, updateCurrentUser } from 'firebase/auth';
import { ArrowLeft, CheckCircle2, LoaderCircle, ShieldCheck } from 'lucide-react';
import { auth } from '../lib/firebase.ts';
import {
  BAKAYISE_PRODUCT_ID,
  brokerCallbackErrorMessage,
  brokerProductMatchesCallback,
  brokerStateIsUsable,
  clearPendingBrokerFlow,
  exchangeBakayiseProductSignInCode,
  finalizeBakayiseProductAccountLink,
  getBakayiseCentralAuth,
  getBrokerCallbackCode,
  getBrokerCallbackError,
  getBrokerCallbackState,
  markExistingAccountLinkRequired,
  persistBakayiseIdentityClaims,
  readPendingBrokerFlow,
  removeBrokerCallbackParameters,
  safeBakayiseBrokerError,
  suppressAutomaticBakayiseHandoff,
} from '../lib/bakayiseBroker.ts';
import { BrandMark } from './BrandMark.tsx';

interface BakayiseCallbackViewProps {
  onComplete: () => void;
  onNeedsExistingAccountLink: () => void;
  onBack: () => void;
}

function getCustomTokenUidHint(token: string): string | null {
  try {
    const payloadSegment = token.split('.')[1];
    if (!payloadSegment) return null;
    const base64 = payloadSegment.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(window.atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))) as Record<string, unknown>;
    const uid = typeof payload.uid === 'string' ? payload.uid : payload.sub;
    return typeof uid === 'string' && uid.length > 0 && uid.length <= 128 ? uid : null;
  } catch {
    return null;
  }
}

export function BakayiseCallbackView({ onComplete, onNeedsExistingAccountLink, onBack }: BakayiseCallbackViewProps) {
  const handled = useRef(false);
  const [status, setStatus] = useState<'working' | 'error' | 'complete'>('working');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;

    void (async () => {
      const flow = readPendingBrokerFlow();
      const returnedState = getBrokerCallbackState();
      const code = getBrokerCallbackCode();
      const brokerError = getBrokerCallbackError();
      if (!flow || !returnedState || !/^[a-f0-9]{64}$/.test(returnedState) || returnedState !== flow.state
        || !brokerStateIsUsable(flow) || !brokerProductMatchesCallback()) {
        removeBrokerCallbackParameters();
        clearPendingBrokerFlow();
        setError('This account response could not be matched to the Konnector browser session. Start again from Konnector.');
        setStatus('error');
        return;
      }

      removeBrokerCallbackParameters();
      if (brokerError) {
        clearPendingBrokerFlow();
        setError(brokerCallbackErrorMessage());
        setStatus('error');
        return;
      }
      if (!code || code.length > 4096) {
        clearPendingBrokerFlow();
        setError('The shared account handoff did not return a code. Return to Konnector and try again.');
        setStatus('error');
        return;
      }

      try {
        const existingProductUser = auth.currentUser;
        if (flow.migration && (!existingProductUser || existingProductUser.uid !== flow.productUid)) {
          throw new Error('The existing Konnector account changed during migration. Sign back into that account and retry.');
        }
        const existingProductIdToken = existingProductUser ? await existingProductUser.getIdToken(true) : '';
        const exchange = await exchangeBakayiseProductSignInCode(code, existingProductIdToken);
        const centralAuth = getBakayiseCentralAuth();
        if (!centralAuth) throw new Error('Bakayise account access is not configured for this Konnector build.');

        if (exchange.linkRequired === true) {
          if (typeof exchange.centralCustomToken !== 'string' || !exchange.centralUid) {
            throw new Error('Bakayise could not prepare the existing-account link. Start again from Konnector.');
          }
          const centralCredential = await signInWithCustomToken(centralAuth, exchange.centralCustomToken);
          if (centralCredential.user.uid !== exchange.centralUid) {
            await signOut(centralAuth);
            throw new Error('The existing-account link returned a different Bakayise identity. Start again.');
          }
          markExistingAccountLinkRequired(exchange.centralUid);
          suppressAutomaticBakayiseHandoff();
          clearPendingBrokerFlow();
          onNeedsExistingAccountLink();
          return;
        }

        if (typeof exchange.customToken !== 'string' || !exchange.customToken
          || typeof exchange.centralCustomToken !== 'string' || !exchange.centralCustomToken
          || typeof exchange.centralUid !== 'string' || !exchange.centralUid
          || typeof exchange.productUid !== 'string' || !exchange.productUid) {
          throw new Error('The shared account handoff did not return both verified Firebase sessions. Start again or contact support.');
        }
        if (existingProductUser && exchange.productUid !== existingProductUser.uid) {
          throw new Error('The returned account did not match your original Konnector user ID. Your existing account remains unchanged.');
        }
        if (flow.migration && exchange.productUid !== flow.productUid) {
          throw new Error('The returned account did not match your original Konnector user ID. Your existing account remains unchanged.');
        }
        if (getCustomTokenUidHint(exchange.customToken) !== exchange.productUid) {
          throw new Error('The returned product session did not match the verified Konnector account.');
        }

        const centralCredential = await signInWithCustomToken(centralAuth, exchange.centralCustomToken);
        if (centralCredential.user.uid !== exchange.centralUid) {
          await signOut(centralAuth);
          throw new Error('The shared account handoff returned a different Bakayise identity. Start again.');
        }
        const credential = await signInWithCustomToken(auth, exchange.customToken);
        if (credential.user.uid !== exchange.productUid) {
          if (existingProductUser) {
            try { await updateCurrentUser(auth, existingProductUser); } catch { await signOut(auth); }
          } else {
            await signOut(auth);
          }
          throw new Error('The returned account did not match your original Konnector user ID. Your existing account remains unchanged.');
        }

        if (exchange.provisioningRequired) {
          const productIdToken = await credential.user.getIdToken(true);
          const linked = await finalizeBakayiseProductAccountLink(productIdToken);
          if (linked.productUid !== credential.user.uid || linked.centralUid !== exchange.centralUid) {
            throw new Error('The Bakayise identity was signed in, but Konnector could not confirm the account mapping. Retry sign-in to finish.');
          }
          if (linked.centralCustomToken) {
            const linkedCentral = await signInWithCustomToken(centralAuth, linked.centralCustomToken);
            if (linkedCentral.user.uid !== exchange.centralUid) throw new Error('The final account link returned a different Bakayise identity.');
          }
          if (linked.customToken) {
            const linkedProduct = await signInWithCustomToken(auth, linked.customToken);
            if (linkedProduct.user.uid !== credential.user.uid) throw new Error('The final account link returned a different Konnector identity.');
            await persistBakayiseIdentityClaims(linkedProduct.user, exchange.centralUid);
          } else {
            await persistBakayiseIdentityClaims(credential.user, exchange.centralUid);
          }
        } else {
          await persistBakayiseIdentityClaims(credential.user, exchange.centralUid);
        }

        clearPendingBrokerFlow();
        setStatus('complete');
        onComplete();
      } catch (caught) {
        clearPendingBrokerFlow();
        const message = caught instanceof Error ? caught.message : '';
        const safeError = message.includes('original Konnector user ID') || message.includes('Konnector account changed')
          ? message
          : safeBakayiseBrokerError(caught).message;
        setError(safeError);
        setStatus('error');
      }
    })();
  }, [onComplete, onNeedsExistingAccountLink]);

  return (
    <main className="min-h-screen bg-stone-50 dark:bg-zinc-950 flex flex-col justify-between p-6">
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between">
        <a href="https://bakayise.com" className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">Bakayise</a>
        <BrandMark />
      </header>
      <section className="w-full max-w-md mx-auto my-12 rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {status === 'working' && <LoaderCircle className="mx-auto h-8 w-8 animate-spin text-lime-600" />}
        {status === 'complete' && <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-600" />}
        {status === 'error' && <ShieldCheck className="mx-auto h-9 w-9 text-amber-600" />}
        <h1 className="mt-5 text-xl font-bold text-slate-900 dark:text-white">
          {status === 'working' ? 'Finishing account access' : status === 'complete' ? 'You’re signed in' : 'Could not complete account access'}
        </h1>
        {status === 'working' && <p className="mt-2 text-sm text-slate-500">Konnector is checking the one-use code and establishing the Central and product sessions.</p>}
        {status === 'error' && <p role="alert" className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">{error}</p>}
        {status === 'error' && <button type="button" onClick={onBack} className="mt-6 inline-flex items-center justify-center gap-2 rounded-lg bg-lime-400 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-lime-300"><ArrowLeft className="h-4 w-4" />Return to Konnector</button>}
      </section>
      <footer className="max-w-6xl w-full mx-auto text-center text-xs text-slate-500">Bakayise account · Konnector workspace permissions remain product-specific</footer>
    </main>
  );
}
