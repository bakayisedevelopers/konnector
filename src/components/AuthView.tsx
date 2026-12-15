import React, { useState } from 'react';
import { sendPasswordResetEmail, signInWithEmailAndPassword, signInWithPopup } from 'firebase/auth';
import { ArrowLeft, CheckCircle2, Mail, ShieldCheck } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase.ts';
import { getFriendlyFirebaseAuthError } from '../lib/authErrors.ts';
import { autoConnectBakayiseIdentity, beginBakayiseProductSignIn } from '../lib/bakayiseBroker.ts';
import { BrandMark } from './BrandMark.tsx';

interface AuthViewProps {
  initialMode?: 'signin' | 'signup';
  allowSignup?: boolean;
  allowSharedAccountSignIn?: boolean;
  sharedAccountButtonLabel?: string;
  showBackButton?: boolean;
  onBack: () => void;
  onOpenLegal: (type: 'privacy' | 'terms') => void;
}

export function AuthView({
  initialMode = 'signin',
  allowSignup = true,
  allowSharedAccountSignIn = allowSignup,
  sharedAccountButtonLabel,
  showBackButton = true,
  onBack,
  onOpenLegal,
}: AuthViewProps) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [popiaAccepted, setPopiaAccepted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const resetMessages = () => {
    setError(null);
    setNotice(null);
  };

  const handleGoogleSignIn = async () => {
    resetMessages();
    setLoading(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const connection = await autoConnectBakayiseIdentity({ user: result.user, interactive: true });
      if (connection.warning) setNotice(connection.warning);
    } catch (err) {
      setError(getFriendlyFirebaseAuthError(err, 'Google Sign-In failed.'));
    } finally {
      setLoading(false);
    }
  };

  const handleBrokerSignIn = () => {
    resetMessages();
    if (mode === 'signup' && !popiaAccepted) {
      setError('Acknowledge the Privacy Policy and Terms of Service to continue.');
      return;
    }
    try {
      beginBakayiseProductSignIn(mode === 'signup' ? 'signup' : 'signin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Account access could not be started.');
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
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
      const connection = await autoConnectBakayiseIdentity({ user: credential.user, interactive: true });
      if (connection.warning) setNotice(connection.warning);
    } catch (err) {
      setError(getFriendlyFirebaseAuthError(err, 'Authentication failed.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-zinc-950 flex flex-col justify-between p-6">
      <div className={`max-w-6xl w-full mx-auto flex items-center ${showBackButton ? 'justify-between' : 'justify-end'}`}>
        {showBackButton && <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"><ArrowLeft className="w-4 h-4" />Back to Konnector</button>}
        <BrandMark />
      </div>

      <div className="w-full max-w-md mx-auto my-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">{mode === 'signin' ? 'Sign in to Konnector' : mode === 'signup' ? 'Create your developer account' : 'Reset your password'}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">{mode === 'signin' ? 'Access your multi-tenant workspaces, channels, and API keys.' : mode === 'signup' ? 'Create your Konnector access and set up a workspace.' : 'Enter your registered email to receive a reset link.'}</p>
        </div>

        {error && <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs leading-5 text-red-700 dark:text-red-300">{error}</div>}
        {notice && <div role="status" className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs leading-5 text-emerald-700 dark:text-emerald-300 flex items-start gap-2"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /><span>{notice}</span></div>}

        {allowSharedAccountSignIn && <div className="space-y-2">
          {mode === 'signup' && <label className="flex items-start gap-2.5 text-xs leading-5 text-slate-600 dark:text-slate-400"><input type="checkbox" checked={popiaAccepted} onChange={(event) => setPopiaAccepted(event.target.checked)} className="mt-0.5 rounded border-slate-300 text-lime-600 focus:ring-lime-500" /><span>I acknowledge the draft <button type="button" onClick={() => onOpenLegal('privacy')} className="text-emerald-700 dark:text-lime-400 underline">Privacy Policy</button> and <button type="button" onClick={() => onOpenLegal('terms')} className="text-emerald-700 dark:text-lime-400 underline">Terms of Service</button>.</span></label>}
          <button type="button" disabled={loading || (mode === 'signup' && !popiaAccepted)} onClick={handleBrokerSignIn} className="w-full flex items-center justify-center gap-2.5 px-4 py-3 text-sm font-semibold rounded-lg bg-slate-950 text-white dark:bg-white dark:text-slate-950 hover:opacity-90 transition-colors disabled:opacity-50">
            <ShieldCheck className="w-4 h-4" />{loading ? 'Opening account access…' : sharedAccountButtonLabel || (mode === 'signup' ? 'Create or use your shared account' : 'Continue to your account')}
          </button>
          <p className="text-center text-xs text-slate-500">Your shared account gives you access to Bakayise products. Existing product accounts connect automatically when you are signed in.</p>
        </div>}

        {mode === 'signup' ? (
          allowSignup && <div className="text-center text-xs text-slate-600 dark:text-slate-400">Already have a Konnector account? <button type="button" onClick={() => { setMode('signin'); resetMessages(); }} className="text-emerald-700 dark:text-lime-400 font-medium hover:underline">Use existing account access</button></div>
        ) : (
          <details open={mode === 'reset'} className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
            <summary className="cursor-pointer text-sm font-semibold text-slate-700 dark:text-slate-200">Use an existing Konnector account</summary>
            <div className="mt-4 space-y-4">
        {mode !== 'reset' && (
          <>
            <button type="button" disabled={loading} onClick={handleGoogleSignIn} className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700/70 transition-colors disabled:opacity-50">
              <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"/><path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"/></svg>
              Continue with Google
            </button>
            <div className="relative flex items-center py-1"><div className="flex-grow border-t border-slate-200 dark:border-slate-800" /><span className="px-3 text-xs text-slate-400">or with email</span><div className="flex-grow border-t border-slate-200 dark:border-slate-800" /></div>
          </>
        )}

        <form onSubmit={handleEmailSubmit} className="space-y-4">
          <div><label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Work email</label><input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="developer@company.com" className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-lime-500" /></div>
          {mode !== 'reset' && <div><div className="flex items-center justify-between mb-1"><label className="text-xs font-medium text-slate-700 dark:text-slate-300">Password</label>{mode === 'signin' && <button type="button" onClick={() => setMode('reset')} className="text-xs text-emerald-700 dark:text-lime-400 hover:underline">Forgot password?</button>}</div><input type="password" required minLength={6} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="••••••••" className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-lime-500" /></div>}
          <button type="submit" disabled={loading} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors disabled:opacity-50"><Mail className="w-4 h-4" />{loading ? 'Processing...' : mode === 'signin' ? 'Sign in with Email' : 'Send Reset Link'}</button>
        </form>

        {mode === 'signin' && allowSignup && <div className="text-center text-xs text-slate-600 dark:text-slate-400">Need an account? <button type="button" onClick={() => { setMode('signup'); resetMessages(); }} className="text-emerald-700 dark:text-lime-400 font-medium hover:underline">Create one using your shared account</button></div>}
            </div>
          </details>
        )}
      </div>
      <div className="max-w-6xl w-full mx-auto text-center text-xs text-slate-500">Protected by Firebase Authentication · Konnector workspace access remains product-specific</div>
    </div>
  );
}
