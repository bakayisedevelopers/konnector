import React, { useState } from 'react';
import { Check, ChevronDown, LoaderCircle, UserRound } from 'lucide-react';
import type { User } from 'firebase/auth';
import { beginBakayiseProductSignIn } from '../lib/bakayiseBroker.ts';

export function BakayiseAccountMenu({ user, centralUser, subtitle = 'Konnector' }: {
  user: User | null;
  centralUser: User | null;
  subtitle?: string;
}) {
  const [open, setOpen] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState('');
  const displayUser = centralUser || user;
  if (!displayUser) return null;
  const name = displayUser.displayName || displayUser.email || 'Bakayise account';
  const photo = displayUser.photoURL || '';
  const initials = name.trim().slice(0, 1).toUpperCase() || <UserRound className="h-4 w-4" />;

  const switchAccount = () => {
    setLaunching(true);
    setError('');
    try {
      beginBakayiseProductSignIn('signin', { switchAccount: true });
    } catch (reason) {
      setLaunching(false);
      setError(reason instanceof Error ? reason.message : 'Could not open the Bakayise account chooser.');
    }
  };

  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label="Open account menu" className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white p-1.5 pr-2 text-slate-700 shadow-sm hover:border-lime-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
        <span className="grid h-8 w-8 place-items-center overflow-hidden rounded-full bg-lime-100 text-xs font-bold text-emerald-900 dark:bg-lime-300/15 dark:text-lime-200">{photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : initials}</span>
        <span className="hidden max-w-32 truncate text-xs font-semibold sm:block">{name}</span>
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
      {open && <div className="absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-3 text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" role="menu">
        <div className="flex items-center gap-3 border-b border-slate-100 px-2 pb-3 dark:border-slate-800">
          <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-lime-100 text-sm font-bold text-emerald-900 dark:bg-lime-300/15 dark:text-lime-200">{photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : initials}</span>
          <span className="min-w-0"><span className="block truncate text-sm font-semibold">{name}</span><span className="block truncate text-xs text-slate-500">{displayUser.email || ''}</span><span className="mt-1 block text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-lime-300">{subtitle}</span></span>
          <Check className="ml-auto h-4 w-4 shrink-0 text-emerald-600 dark:text-lime-300" />
        </div>
        <button type="button" role="menuitem" onClick={switchAccount} disabled={launching} className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-lime-300 px-3 py-2.5 text-xs font-bold text-slate-950 hover:bg-lime-200 disabled:opacity-70">
          {launching ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null} Switch account
        </button>
        {error ? <p role="alert" className="mt-2 text-xs leading-5 text-rose-600">{error}</p> : null}
        <a href="https://bakayise.com/account" target="_blank" rel="noreferrer" role="menuitem" className="mt-2 block rounded-xl px-3 py-2 text-center text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800">Manage Bakayise account</a>
      </div>}
    </div>
  );
}
