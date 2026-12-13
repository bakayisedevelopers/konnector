import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { ArrowLeft, CheckCircle2, Mail, ShieldCheck } from 'lucide-react';
import { useApp } from '../contexts/AppContext.tsx';
import { auth, googleProvider } from '../lib/firebase.ts';
import { beginBakayiseProductSignIn, safeBakayiseBrokerError, startBakayiseProductLink } from '../lib/bakayiseBroker.ts';
import { BrandMark } from './BrandMark.tsx';

interface AuthViewProps {
  initialMode?: 'signin' | 'signup';
  initialLinkMode?: boolean;
  allowSignup?: boolean;
  onStartLink?: () => void;
  onCancelLink?: () => void;
  onBack: () => void;
  onOpenLegal: (type: 'privacy' | 'terms') => void;
}

export function AuthView({ initialMode = 'signin', initialLinkMode = false, allowSignup = true, onStartLink, onCancelLink, onBack, onOpenLegal }: AuthViewProps) {
  const { user } = useApp();
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>(initialMode);
  const [linkMode, setLinkMode] = useState(initialLinkMode);
  const [linkReadyUid, setLinkReadyUid] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [popiaAccepted, setPopiaAccepted] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const currentUser = user;
  const hasGoogleProvider = Boolean(currentUser?.providerData.some((provider) => provider.providerId === 'google.com'));
  const hasPasswordProvider = Boolean(currentUser?.providerData.some((provider) => provider.providerId === 'password'));

  const resetMessages = () => {
    setError(null);
    setNotice(null);
  };

  const handleGoogleSignIn = async () => {
    resetMessages();
    setLoading(true);
    try {
      if (linkMode && auth.currentUser) {
        const result = await reauthenticateWithPopup(auth.currentUser, googleProvider);
        setLinkReadyUid(result.user.uid);
        setNotice('Your existing Konnector account was freshly reauthenticated. Continue to link it with Bakayise.');
      } else {
        await signInWithPopup(auth, googleProvider);
        if (linkMode) setNotice('You signed in to your existing Konnector account. Reauthenticate once more to confirm the link.');
      }
    } catch (err) {
      setError(linkMode ? 'Konnector could not verify this Google account. Your existing data was not changed.' : err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleBrokerSignIn = () => {
    resetMessages();
    try {
      beginBakayiseProductSignIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bakayise sign-in could not be started.');
    }
  };

  const handleStartProductLink = async () => {
    const user = auth.currentUser;
    if (!user || linkReadyUid !== user.uid) {
      setError('Sign in to and freshly reauthenticate the existing Konnector account before continuing.');
      return;
    }
    if (!user.emailVerified) {
      setError('Verify the email on this Konnector account before linking it with Bakayise.');
      return;
    }
    resetMessages();
    setLoading(true);
    try {
      await startBakayiseProductLink(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : safeBakayiseBrokerError(err, 'link').message);
      setLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);

    try {
      if (mode === 'reset') {
        await sendPasswordResetEmail(auth, email.trim());
        setNotice('Password reset instructions sent. Check your inbox.');
        return;
      }

      if (linkMode && auth.currentUser) {
        if (!auth.currentUser.email) {
          setError('This account has no email/password sign-in method. Reauthenticate with its existing sign-in method.');
          return;
        }
        const credential = EmailAuthProvider.credential(auth.currentUser.email, password);
        const result = await reauthenticateWithCredential(auth.currentUser, credential);
        setLinkReadyUid(result.user.uid);
        setPassword('');
        setNotice('Your existing Konnector account was freshly reauthenticated. Continue to link it with Bakayise.');
        return;
      }

      if (linkMode) {
        await signInWithEmailAndPassword(auth, email.trim(), password);
        setPassword('');
        setLinkReadyUid(null);
        setNotice('You signed in to your existing Konnector account. Reauthenticate it to confirm the link.');
        return;
      }

      if (mode === 'signup') {
        if (!popiaAccepted) {
          setError('Please acknowledge the POPIA privacy notice to create an account.');
          return;
        }
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (name.trim()) await updateProfile(cred.user, { displayName: name.trim() });
        await sendEmailVerification(cred.user);
        setNotice('Account created. A verification email has been sent—verify your email to enable workspace writes.');
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (err) {
      setError(linkMode ? 'Konnector could not verify these account details. No account or workspace data was changed.' : err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleReauthenticateGoogle = async () => {
    if (!auth.currentUser) return;
    resetMessages();
    setLoading(true);
    try {
      const result = await reauthenticateWithPopup(auth.currentUser, googleProvider);
      setLinkReadyUid(result.user.uid);
      setNotice('Your existing Konnector account was freshly reauthenticated. Continue to link it with Bakayise.');
    } catch {
      setError('Konnector could not verify this Google account. Your existing data was not changed.');
    } finally {
      setLoading(false);
    }
  };

  const cancelLinkMode = () => {
    setLinkMode(false);
    setLinkReadyUid(null);
    setMode('signin');
    resetMessages();
    onCancelLink?.();
  };

  if (linkMode) {
    return (
      <div className="min-h-screen bg-stone-50 dark:bg-zinc-950 flex flex-col justify-between p-6">
        <div className="max-w-6xl w-full mx-auto flex items-center justify-between">
          <button type="button" onClick={cancelLinkMode} className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"><ArrowLeft className="w-4 h-4" />Cancel linking</button>
          <BrandMark />
        </div>
        <div className="w-full max-w-lg mx-auto my-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-lime-400"><ShieldCheck className="w-4 h-4" />Preserve your existing account</div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Link your Konnector account</h1>
            <p className="text-sm leading-6 text-slate-600 dark:text-slate-400">Sign in to the Konnector account that owns your workspaces, then reauthenticate it. Konnector will keep that account’s original user ID and data.</p>
          </div>
          {error && <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs leading-5 text-red-700 dark:text-red-300">{error}</div>}
          {notice && <div role="status" className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs leading-5 text-emerald-700 dark:text-emerald-300 flex items-start gap-2"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /><span>{notice}</span></div>}

          {linkReadyUid && auth.currentUser?.uid === linkReadyUid ? (
            <div className="space-y-4">
              <p className="text-sm text-slate-700 dark:text-slate-300">Confirmed existing account: <strong>{auth.currentUser.email || 'Konnector user'}</strong></p>
              <button type="button" disabled={loading} onClick={() => void handleStartProductLink()} className="w-full rounded-lg bg-lime-400 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-lime-300 disabled:opacity-50">{loading ? 'Preparing secure link…' : 'Continue to Bakayise to confirm'}</button>
            </div>
          ) : auth.currentUser ? (
            <div className="space-y-4">
              <p className="text-sm text-slate-700 dark:text-slate-300">Signed in as <strong>{auth.currentUser.email || 'Konnector user'}</strong>. Reauthenticate using this account’s current sign-in method.</p>
              {hasGoogleProvider && <button type="button" disabled={loading} onClick={() => void handleReauthenticateGoogle()} className="w-full rounded-lg border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 disabled:opacity-50">Verify with Google</button>}
              {hasPasswordProvider && auth.currentUser.email && (
                <form onSubmit={handleEmailSubmit} className="space-y-3">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Current Konnector password<input type="password" required value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" /></label>
                  <button type="submit" disabled={loading} className="w-full rounded-lg border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 disabled:opacity-50">Verify current password</button>
                </form>
              )}
              {!hasGoogleProvider && !hasPasswordProvider && <p className="text-xs leading-5 text-slate-500">This account uses a sign-in method not available here. Sign out and sign in again with the account’s current method.</p>}
            </div>
          ) : (
            <div className="space-y-5">
              <button type="button" disabled={loading} onClick={() => void handleGoogleSignIn()} className="w-full rounded-lg border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 disabled:opacity-50">Sign in to existing account with Google</button>
              <div className="relative flex items-center"><div className="grow border-t border-slate-200 dark:border-slate-800" /><span className="px-3 text-xs text-slate-400">or use email and password</span><div className="grow border-t border-slate-200 dark:border-slate-800" /></div>
              <form onSubmit={handleEmailSubmit} className="space-y-3">
                {mode === 'reset' ? (
                  <>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Existing account email<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" /></label>
                    <button type="submit" disabled={loading} className="w-full rounded-lg bg-lime-400 px-4 py-2.5 text-sm font-semibold text-slate-950">Send reset link</button>
                    <button type="button" onClick={() => setMode('signin')} className="w-full text-xs text-emerald-700 underline dark:text-lime-400">Back to existing account sign-in</button>
                  </>
                ) : (
                  <>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Existing account email<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" /></label>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Current Konnector password<input type="password" required minLength={6} value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" /></label>
                    <button type="submit" disabled={loading} className="w-full rounded-lg border border-slate-300 px-4 py-3 text-sm font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800 disabled:opacity-50">Sign in to existing account</button>
                    <button type="button" onClick={() => setMode('reset')} className="w-full text-xs text-emerald-700 underline dark:text-lime-400">Forgot your password?</button>
                  </>
                )}
              </form>
            </div>
          )}
          <p className="text-[11px] leading-5 text-slate-500">Email, name, or phone matches are not used to claim an account. If this Bakayise identity is already linked elsewhere, Konnector stops without merging data.</p>
        </div>
        <div className="max-w-6xl w-full mx-auto text-center text-xs text-slate-500">Workspace roles and permissions remain attached to the Konnector account</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-zinc-950 flex flex-col justify-between p-6">
      <div className="max-w-6xl w-full mx-auto flex items-center justify-between">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"><ArrowLeft className="w-4 h-4" />Back to Konnector</button>
        <BrandMark />
      </div>

      <div className="w-full max-w-md mx-auto my-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">{mode === 'signin' ? 'Sign in to Konnector' : mode === 'signup' ? 'Create your developer account' : 'Reset your password'}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">{mode === 'signin' ? 'Access your multi-tenant workspaces, channels, and API keys.' : mode === 'signup' ? 'Create your Konnector access and set up a workspace.' : 'Enter your registered email to receive a reset link.'}</p>
        </div>

        {error && <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs leading-5 text-red-700 dark:text-red-300">{error}</div>}
        {notice && <div role="status" className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs leading-5 text-emerald-700 dark:text-emerald-300 flex items-start gap-2"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /><span>{notice}</span></div>}

        {mode !== 'reset' && (
          <>
            {allowSignup && <button type="button" onClick={() => { resetMessages(); if (onStartLink) onStartLink(); else { setLinkMode(true); setLinkReadyUid(null); } }} className="w-full rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">I already have a Konnector account — link it first</button>}
            <button type="button" disabled={loading} onClick={handleGoogleSignIn} className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700/70 transition-colors disabled:opacity-50">
              <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"/><path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"/></svg>
              Continue with Google
            </button>
            {allowSignup && <button type="button" disabled={loading} onClick={handleBrokerSignIn} className="w-full flex items-center justify-center gap-2.5 px-4 py-3 text-sm font-semibold rounded-lg bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 transition-colors disabled:opacity-50">
              <ShieldCheck className="w-4 h-4" />{loading ? 'Opening Bakayise…' : 'Continue with Bakayise'}
            </button>}
            <div className="relative flex items-center py-1"><div className="flex-grow border-t border-slate-200 dark:border-slate-800" /><span className="px-3 text-xs text-slate-400">or with email</span><div className="flex-grow border-t border-slate-200 dark:border-slate-800" /></div>
          </>
        )}

        <form onSubmit={handleEmailSubmit} className="space-y-4">
          {mode === 'signup' && <div><label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Full name</label><input type="text" required value={name} onChange={(event) => setName(event.target.value)} placeholder="Alex Mokoena" className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-lime-500" /></div>}
          <div><label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Work email</label><input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="developer@company.com" className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-lime-500" /></div>
          {mode !== 'reset' && <div><div className="flex items-center justify-between mb-1"><label className="text-xs font-medium text-slate-700 dark:text-slate-300">Password</label>{mode === 'signin' && <button type="button" onClick={() => setMode('reset')} className="text-xs text-emerald-700 dark:text-lime-400 hover:underline">Forgot password?</button>}</div><input type="password" required minLength={6} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="••••••••" className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-lime-500" /></div>}
          {mode === 'signup' && <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400"><input type="checkbox" checked={popiaAccepted} onChange={(event) => setPopiaAccepted(event.target.checked)} className="mt-0.5 rounded border-slate-300 text-lime-600 focus:ring-lime-500" /><span>I acknowledge the draft <button type="button" onClick={() => onOpenLegal('privacy')} className="text-emerald-700 dark:text-lime-400 underline">Privacy Policy</button> and <button type="button" onClick={() => onOpenLegal('terms')} className="text-emerald-700 dark:text-lime-400 underline">Terms of Service</button>.</span></label>}
          <button type="submit" disabled={loading} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors disabled:opacity-50"><Mail className="w-4 h-4" />{loading ? 'Processing...' : mode === 'signin' ? 'Sign in with Email' : mode === 'signup' ? 'Create Account' : 'Send Reset Link'}</button>
        </form>

        {allowSignup && <div className="text-center text-xs text-slate-600 dark:text-slate-400">{mode === 'signin' ? <>New to Konnector? <button type="button" onClick={() => { setMode('signup'); resetMessages(); }} className="text-emerald-700 dark:text-lime-400 font-medium hover:underline">Create an account</button></> : <>Already have an account? <button type="button" onClick={() => { setMode('signin'); resetMessages(); }} className="text-emerald-700 dark:text-lime-400 font-medium hover:underline">Sign in</button></>}</div>}
      </div>
      <div className="max-w-6xl w-full mx-auto text-center text-xs text-slate-500">Protected by Firebase Authentication · Konnector workspace access remains product-specific</div>
    </div>
  );
}
