import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, sendEmailVerification, type User } from 'firebase/auth';
import { CheckCircle2, LoaderCircle, ShieldCheck, UserRoundPlus } from 'lucide-react';
import {
  autoConnectBakayiseIdentity,
  beginBakayiseCredentialMigration,
  beginBakayiseProductSignIn,
  consumeBakayiseCredentialMigrationCompletion,
  getBakayiseAccountProfile,
  getBakayiseCentralAuth,
  getBakayiseIdentity,
} from '../lib/bakayiseBroker.ts';
import { needsLegacyAccountEmailVerification } from '../lib/bakayiseVerificationUi.ts';
import { useApp } from '../contexts/AppContext.tsx';

export function BakayiseMigrationNotice() {
  const { user } = useApp();
  const isAdminPortal = typeof window !== 'undefined'
    && ['admin.konnector.bakayise.com', 'bakayise-konnector-admin.web.app'].includes(window.location.hostname.toLowerCase());
  const [centralUser, setCentralUser] = useState<User | null>(null);
  const [identityUid, setIdentityUid] = useState('');
  const [credentialMigrationRequired, setCredentialMigrationRequired] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [pending, setPending] = useState(false);
  const [success, setSuccess] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const isBrokerCallback = typeof window !== 'undefined'
    && [ '/auth/bakayise/callback', '/auth/bakayise/migration-callback' ].includes(window.location.pathname);

  useEffect(() => {
    const auth = getBakayiseCentralAuth();
    if (!auth) return undefined;
    return onAuthStateChanged(auth, setCentralUser, () => setCentralUser(null));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setIdentityUid('');
    if (!user) return () => { cancelled = true; };
    void getBakayiseIdentity(user).then((identity) => {
      if (!cancelled) setIdentityUid(identity?.uid || '');
    }).catch(() => {
      if (!cancelled) setIdentityUid('');
    });
    return () => { cancelled = true; };
  }, [user?.uid]);

  useEffect(() => {
    let cancelled = false;
    setCredentialMigrationRequired(false);
    const centralUid = identityUid || centralUser?.uid || '';
    if (!centralUid || centralUser?.uid !== centralUid) return () => { cancelled = true; };
    void getBakayiseAccountProfile(centralUid).then((profile) => {
      if (!cancelled) setCredentialMigrationRequired(profile?.credentialMigrationStatus === 'password-required');
    }).catch(() => {
      if (!cancelled) setCredentialMigrationRequired(false);
    });
    return () => { cancelled = true; };
  }, [identityUid, centralUser?.uid]);

  useEffect(() => {
    if (!user?.uid) {
      setDismissed(false);
      return;
    }
    try { setDismissed(window.sessionStorage.getItem(`konnector:bakayise-migration-dismissed:${user.uid}`) === '1'); } catch { setDismissed(false); }
  }, [user?.uid]);

  useEffect(() => {
    if (consumeBakayiseCredentialMigrationCompletion()) {
      setSuccess(true);
      setMessage('Your Bakayise password is set. Your Konnector account is connected and its workspace access is unchanged.');
    }
  }, [user?.uid, centralUser?.uid]);

  useEffect(() => {
    if (!user || !centralUser || identityUid || !user.email || !centralUser.email
      || user.email.trim().toLowerCase() !== centralUser.email.trim().toLowerCase()) return;
    let cancelled = false;
    void autoConnectBakayiseIdentity({ user, force: true }).then((result) => {
      if (cancelled) return;
      if (result.connected) {
        if (!isAdminPortal) {
          setMessage('Your Konnector account is connected to your Bakayise account. Your existing workspace access is preserved.');
          return;
        }

        // Linking adds custom claims to the existing product UID. The UID does
        // not change, so the initial identity lookup will not run again on its
        // own. Refresh and verify the claim before dismissing the Admin prompt.
        void (async () => {
          try {
            await user.getIdToken(true);
            const identity = await getBakayiseIdentity(user);
            if (cancelled) return;
            if (!identity?.uid || identity.uid !== centralUser.uid) {
              setError('The account link was not confirmed in this Konnector session. Retry the connection from this page.');
              return;
            }
            setIdentityUid(identity.uid);
            setError('');
            setMessage('Your Konnector account is connected to your Bakayise account. Your existing workspace access is preserved.');
          } catch {
            if (!cancelled) setError('Konnector could not confirm the Bakayise account link. Retry the connection from this page.');
          }
        })();
      } else if (result.warning) setError(result.warning);
    });
    return () => { cancelled = true; };
  }, [user?.uid, centralUser?.uid, identityUid, isAdminPortal]);

  const sendVerification = async () => {
    if (!user) return;
    setPending(true);
    setError('');
    try {
      await sendEmailVerification(user);
      setMessage(`We sent a verification email to ${user.email || 'your account'}. Verify it, return here, then select “I’ve verified”.`);
    } catch (cause) {
      const code = typeof (cause as { code?: unknown })?.code === 'string' ? (cause as { code: string }).code : 'unknown';
      setError(`Konnector could not send a verification email (${code}). Try again or contact support.`);
    } finally {
      setPending(false);
    }
  };

  const confirmVerification = async () => {
    if (!user) return;
    setPending(true);
    setError('');
    try {
      await user.reload();
      await user.getIdToken(true);
      if (!user.emailVerified) {
        setMessage('Konnector has not received the email verification yet. Open the message link, then check again.');
      } else {
        setMessage('Email verified. You can now connect this Konnector account to Bakayise.');
      }
    } catch {
      setError('Konnector could not check the email verification status. Please try again.');
    } finally {
      setPending(false);
    }
  };

  const startMigration = (intent: 'signin' | 'signup') => {
    setPending(true);
    setError('');
    try {
      beginBakayiseProductSignIn(intent, { migration: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open Bakayise account setup.');
      setPending(false);
    }
  };

  const startPasswordMigration = async () => {
    setPending(true);
    setError('');
    try {
      await beginBakayiseCredentialMigration();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open Bakayise password setup.');
      setPending(false);
    }
  };

  const dismiss = () => {
    if (user?.uid) {
      try { window.sessionStorage.setItem(`konnector:bakayise-migration-dismissed:${user.uid}`, '1'); } catch { /* best effort */ }
    }
    setDismissed(true);
    setError('');
  };

  if (isBrokerCallback) return null;

  const legacyMigrationRequired = Boolean(user && !identityUid);
  const passwordMigrationRequired = Boolean(user && identityUid && centralUser?.uid === identityUid && credentialMigrationRequired);

  return (
    <>
      {success && <div role="status" className="fixed bottom-5 left-1/2 z-[80] w-[min(92vw,38rem)] -translate-x-1/2 rounded-xl border border-emerald-500/30 bg-emerald-950 px-4 py-3 text-sm text-emerald-100 shadow-xl"><CheckCircle2 className="mr-2 inline h-4 w-4" />{message}</div>}
      {(message && identityUid && !success) && <div role="status" className="fixed bottom-5 left-1/2 z-[80] w-[min(92vw,38rem)] -translate-x-1/2 rounded-xl border border-emerald-500/30 bg-emerald-950 px-4 py-3 text-sm text-emerald-100 shadow-xl"><CheckCircle2 className="mr-2 inline h-4 w-4" />{message}</div>}
      {user && legacyMigrationRequired && !dismissed && (
        <div className="fixed inset-0 z-[90] grid place-items-center overflow-y-auto bg-slate-950/75 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="bakayise-migration-title" className="w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 p-6 text-center text-white shadow-2xl sm:p-8">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-lime-300/20 bg-lime-300/10 text-lime-200"><UserRoundPlus className="h-6 w-6" /></span>
            <h2 id="bakayise-migration-title" className="mt-5 text-xl font-bold">Connect your Konnector account</h2>
            <p className="mt-3 text-sm leading-6 text-slate-300">Use your Bakayise account for future sign-ins. Konnector will connect the verified Central identity to this existing profile, preserving its UID, workspaces, roles, and data.</p>
            {user.email && <p className="mt-3 break-all text-xs text-slate-400">Konnector account: {user.email}</p>}
            {needsLegacyAccountEmailVerification(user, Boolean(identityUid)) ? (
              <div className="mt-5 space-y-3">
                <p className="rounded-lg border border-amber-300/20 bg-amber-300/10 px-3 py-2 text-sm text-amber-100">Verify this Konnector email before connecting it to Bakayise.</p>
                <button type="button" onClick={() => void sendVerification()} disabled={pending} className="w-full rounded-xl bg-lime-300 px-4 py-3 text-sm font-bold text-slate-950 disabled:opacity-60">{pending ? 'Please wait…' : 'Send verification email'}</button>
                <button type="button" onClick={() => void confirmVerification()} disabled={pending} className="w-full rounded-xl border border-white/15 px-4 py-3 text-sm font-semibold text-slate-100 disabled:opacity-60">I’ve verified my email</button>
              </div>
            ) : (
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <button type="button" onClick={() => startMigration('signin')} disabled={pending} className="rounded-xl bg-lime-300 px-4 py-3 text-sm font-bold text-slate-950 disabled:opacity-60">{pending ? 'Opening…' : 'I have a Bakayise account'}</button>
                <button type="button" onClick={() => startMigration('signup')} disabled={pending} className="rounded-xl border border-white/15 px-4 py-3 text-sm font-semibold text-slate-100 disabled:opacity-60">Create a Bakayise account</button>
              </div>
            )}
            {message && !success && <p role="status" className="mt-4 text-sm text-slate-300">{message}</p>}
            {error && <p role="alert" className="mt-4 rounded-lg bg-rose-950/70 px-3 py-2 text-sm text-rose-200">{error}</p>}
            <button type="button" onClick={dismiss} disabled={pending} className="mt-5 text-sm text-slate-400 underline underline-offset-4 disabled:opacity-60">Do this later</button>
          </section>
        </div>
      )}
      {user && passwordMigrationRequired && (
        <div className="fixed inset-0 z-[90] grid place-items-center overflow-y-auto bg-slate-950/75 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="bakayise-password-migration-title" className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6 text-center text-white shadow-2xl sm:p-8">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-sky-300/20 bg-sky-300/10 text-sky-200"><ShieldCheck className="h-6 w-6" /></span>
            <h2 id="bakayise-password-migration-title" className="text-xl font-bold">Set your Bakayise password</h2>
            <p className="text-sm leading-6 text-slate-300">This Bakayise account was created from your existing Konnector sign-in. Set a Central password once to finish migration. Your Konnector UID, workspace access, roles, and data remain in place.</p>
            {error && <p role="alert" className="rounded-lg bg-rose-950/70 px-3 py-2 text-sm text-rose-200">{error}</p>}
            <button type="button" onClick={() => void startPasswordMigration()} disabled={pending} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-lime-300 px-4 py-3 text-sm font-bold text-slate-950 disabled:opacity-60">{pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}{pending ? 'Opening Bakayise…' : 'Set Bakayise password'}</button>
          </section>
        </div>
      )}
    </>
  );
}
