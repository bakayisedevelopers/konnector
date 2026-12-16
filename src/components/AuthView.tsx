import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, ShieldCheck } from 'lucide-react';
import { beginBakayiseProductSignIn } from '../lib/bakayiseBroker.ts';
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
  allowSharedAccountSignIn = true,
  sharedAccountButtonLabel,
  showBackButton = true,
  onBack,
  onOpenLegal,
}: AuthViewProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>(initialMode === 'signup' && allowSignup ? 'signup' : 'signin');
  const [popiaAccepted, setPopiaAccepted] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const selectMode = (nextMode: 'signin' | 'signup') => {
    if (nextMode === 'signup' && !allowSignup) return;
    setMode(nextMode);
    setError(null);
    setNotice(null);
  };

  const handleContinue = () => {
    setError(null);
    setNotice(null);
    if (mode === 'signup' && !popiaAccepted) {
      setError('Acknowledge the Privacy Notice and Terms of Service to continue.');
      return;
    }
    if (!allowSharedAccountSignIn) {
      setError('Bakayise Central account access is unavailable in this build. Please try again later.');
      return;
    }
    setLoading(true);
    try {
      beginBakayiseProductSignIn(mode);
    } catch (reason) {
      setLoading(false);
      setError(reason instanceof Error ? reason.message : 'Account access could not be started.');
    }
  };

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-zinc-950 flex flex-col justify-between p-6">
      <div className={`max-w-6xl w-full mx-auto flex items-center ${showBackButton ? 'justify-between' : 'justify-end'}`}>
        {showBackButton && <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"><ArrowLeft className="w-4 h-4" />Back to Konnector</button>}
        <BrandMark />
      </div>

      <div className="w-full max-w-md mx-auto my-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
        <div className="space-y-1.5 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">{mode === 'signin' ? 'Sign in to Konnector' : 'Create your Konnector access'}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">Use your Bakayise Central account to open your Konnector workspaces.</p>
        </div>

        <div role="tablist" aria-label="Account access" className={`grid ${allowSignup ? 'grid-cols-2' : 'grid-cols-1'} rounded-lg bg-slate-100 p-1 dark:bg-slate-950`}>
          <button type="button" role="tab" aria-selected={mode === 'signin'} onClick={() => selectMode('signin')} className={`rounded-md px-3 py-2.5 text-sm font-semibold transition-colors ${mode === 'signin' ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-800 dark:text-white' : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'}`}>Sign In</button>
          {allowSignup && <button type="button" role="tab" aria-selected={mode === 'signup'} onClick={() => selectMode('signup')} className={`rounded-md px-3 py-2.5 text-sm font-semibold transition-colors ${mode === 'signup' ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-800 dark:text-white' : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'}`}>Sign Up</button>}
        </div>

        {error && <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs leading-5 text-red-700 dark:text-red-300">{error}</div>}
        {notice && <div role="status" className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs leading-5 text-emerald-700 dark:text-emerald-300 flex items-start gap-2"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /><span>{notice}</span></div>}

        {mode === 'signup' && allowSignup && <label className="flex items-start gap-2.5 text-xs leading-5 text-slate-600 dark:text-slate-400">
          <input type="checkbox" checked={popiaAccepted} onChange={(event) => setPopiaAccepted(event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-lime-600 focus:ring-lime-500" />
          <span>I acknowledge the <button type="button" onClick={() => onOpenLegal('privacy')} className="text-emerald-700 dark:text-lime-400 underline">Privacy Notice</button> and agree to the <button type="button" onClick={() => onOpenLegal('terms')} className="text-emerald-700 dark:text-lime-400 underline">Terms of Service</button>.</span>
        </label>}

        <button type="button" disabled={loading || (mode === 'signup' && !popiaAccepted)} onClick={handleContinue} className="w-full flex items-center justify-center gap-2.5 px-4 py-3 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors disabled:opacity-50">
          <ShieldCheck className="w-4 h-4" />{loading ? 'Opening Bakayise Central…' : sharedAccountButtonLabel || (mode === 'signup' ? 'Sign Up' : 'Sign In')}
        </button>
        <p className="text-center text-xs leading-5 text-slate-500 dark:text-slate-400">Your Bakayise account is shared across Bakayise products. Konnector keeps workspace roles and business data in Konnector.</p>
      </div>
      <div className="max-w-6xl w-full mx-auto text-center text-xs text-slate-500">Bakayise Central manages sign-in · Konnector workspace access remains product-specific</div>
    </div>
  );
}
