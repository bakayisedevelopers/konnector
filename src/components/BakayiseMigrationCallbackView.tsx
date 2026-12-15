import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, LoaderCircle, ShieldCheck } from 'lucide-react';
import { completeBakayiseCredentialMigrationCallback } from '../lib/bakayiseBroker.ts';
import { BrandMark } from './BrandMark.tsx';

export function BakayiseMigrationCallbackView() {
  const handled = useRef(false);
  const [status, setStatus] = useState<'working' | 'error'>('working');
  const [error, setError] = useState('');

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    const returnedState = new URL(window.location.href).searchParams.get('state');
    window.history.replaceState(window.history.state, '', window.location.pathname);
    void completeBakayiseCredentialMigrationCallback(returnedState).then((returnTo) => {
      window.location.replace(returnTo);
    }).catch((cause) => {
      setError(cause instanceof Error ? cause.message : 'The password migration could not be confirmed. Return to Konnector and retry.');
      setStatus('error');
    });
  }, []);

  return (
    <main className="min-h-screen bg-stone-50 dark:bg-zinc-950 flex flex-col justify-between p-6">
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between">
        <a href="https://konnector.bakayise.com" className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">Konnector</a>
        <BrandMark />
      </header>
      <section className="w-full max-w-md mx-auto my-12 rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {status === 'working' ? <LoaderCircle className="mx-auto h-8 w-8 animate-spin text-lime-600" /> : <ShieldCheck className="mx-auto h-9 w-9 text-amber-600" />}
        <h1 className="mt-5 text-xl font-bold text-slate-900 dark:text-white">{status === 'working' ? 'Confirming your Bakayise password' : 'Could not confirm the migration'}</h1>
        {status === 'working' && <p className="mt-2 text-sm text-slate-500">Konnector is checking the Bakayise account status before returning you to your workspace.</p>}
        {status === 'error' && <p role="alert" className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">{error}</p>}
        {status === 'error' && <a href="https://konnector.bakayise.com" className="mt-6 inline-flex items-center justify-center rounded-lg bg-lime-400 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-lime-300">Return to Konnector</a>}
      </section>
      <footer className="max-w-6xl w-full mx-auto text-center text-xs text-slate-500"><CheckCircle2 className="mr-1 inline h-3.5 w-3.5" />Bakayise account · Konnector workspace permissions remain product-specific</footer>
    </main>
  );
}
