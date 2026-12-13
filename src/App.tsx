import React, { useState } from 'react';
import { ArrowLeft, LogOut, ShieldAlert } from 'lucide-react';
import { AuthView } from './components/AuthView.tsx';
import { BrandMark } from './components/BrandMark.tsx';
import { DashboardShell } from './components/dashboard/DashboardShell.tsx';
import { DeveloperDocsView } from './components/dashboard/DeveloperDocsView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { LegalModal } from './components/LegalModal.tsx';
import { OnboardingWizard } from './components/OnboardingWizard.tsx';
import { SuperAdminView } from './components/dashboard/SuperAdminView.tsx';
import { BakayiseCallbackView } from './components/BakayiseCallbackView.tsx';
import { AppProvider, useApp } from './contexts/AppContext.tsx';
import { ThemeProvider } from './contexts/ThemeContext.tsx';
import { BAKAYISE_CALLBACK_PATH, returnToProductHome } from './lib/bakayiseBroker.ts';

type ViewMode = 'landing' | 'auth-signin' | 'auth-signup' | 'auth-link' | 'docs' | 'console';

function AppRouter() {
  const { authReady, user, workspaces, isSuperAdmin, logout } = useApp();
  const [view, setView] = useState<ViewMode>('landing');
  const [legalDoc, setLegalDoc] = useState<'privacy' | 'terms' | null>(null);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-sm font-medium text-slate-500">Initializing Konnector...</div>
      </div>
    );
  }

  const hostname = typeof window === 'undefined' ? '' : window.location.hostname.toLowerCase();
  const isAdminPortal = hostname === 'admin.konnector.bakayise.com' || hostname === 'bakayise-konnector-admin.web.app';
  const pathname = typeof window === 'undefined' ? '' : window.location.pathname.replace(/\/+$/, '') || '/';
  if (pathname === BAKAYISE_CALLBACK_PATH) {
    return (
      <BakayiseCallbackView
        onComplete={() => { returnToProductHome(); setView('console'); }}
        onBack={() => { returnToProductHome(); setView('auth-signin'); }}
      />
    );
  }
  if (isAdminPortal) {
    if (!user) {
      return (
        <AuthView
          initialMode="signin"
          allowSignup={false}
          onBack={() => window.location.assign('https://konnector.bakayise.com')}
          onOpenLegal={setLegalDoc}
        />
      );
    }
    if (!isSuperAdmin) {
      return (
        <main className="relative grid min-h-screen place-items-center overflow-hidden bg-[#0a0f0c] p-6 text-white">
          <div aria-hidden="true" className="pointer-events-none absolute -right-32 -top-40 h-[520px] w-[520px] rounded-full border border-lime-300/[0.08]" />
          <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-20 h-[340px] w-[340px] rounded-full border border-lime-300/[0.08]" />
          <div className="absolute left-6 top-6 sm:left-10 sm:top-9"><span className="inline-flex items-center gap-2.5"><BrandMark showWordmark={false} /><span className="font-display text-lg font-bold tracking-tight text-white">Konnector</span></span></div>
          <section className="relative w-full max-w-lg rounded-[28px] border border-white/10 bg-[#111a15] p-7 text-center shadow-2xl shadow-black/30 sm:p-10">
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl border border-amber-200/15 bg-amber-300/10 text-amber-200"><ShieldAlert className="h-7 w-7" /></span>
            <p className="mt-6 text-[10px] font-bold uppercase tracking-[0.22em] text-lime-300">Konnector platform</p>
            <h1 className="mt-2 font-display text-2xl font-bold tracking-tight sm:text-3xl">Administrator access required</h1>
            <p className="mx-auto mt-3 max-w-sm text-sm leading-6 text-slate-400">This private portal is limited to verified Konnector platform administrators. Your account is signed in, but it does not have admin access.</p>
            <div className="mt-7 flex flex-col justify-center gap-2.5 sm:flex-row">
              <button type="button" onClick={() => void logout()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-lime-300 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-lime-200"><LogOut className="h-4 w-4" /> Sign out</button>
              <a href="https://konnector.bakayise.com" className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-3 text-sm font-semibold text-slate-200 transition hover:bg-white/5"><ArrowLeft className="h-4 w-4" /> Go to Konnector</a>
            </div>
            <p className="mt-6 text-[11px] text-slate-500">Need access? Contact your Konnector platform administrator.</p>
          </section>
          <a href="https://bakayise.com" className="absolute bottom-6 text-[11px] font-medium text-slate-500 transition hover:text-slate-300">Bakayise · Konnector administration</a>
        </main>
      );
    }
    return <SuperAdminView />;
  }

  // If authenticated and user requested console (or signed in from auth screen)
  if (user && (view === 'console' || view === 'auth-signin' || view === 'auth-signup')) {
    if (workspaces.length === 0) {
      return <OnboardingWizard />;
    }
    return <DashboardShell onBackToLanding={() => setView('landing')} onLinkBakayise={() => setView('auth-link')} />;
  }

  if (view === 'auth-link') {
    return (
      <AuthView
        initialMode="signin"
        initialLinkMode
        allowSignup={false}
        onBack={() => setView(user ? 'console' : 'landing')}
        onCancelLink={() => setView(user ? 'console' : 'auth-signin')}
        onOpenLegal={setLegalDoc}
      />
    );
  }

  if (view === 'auth-signin' || view === 'auth-signup') {
    return (
      <>
        <AuthView
          initialMode={view === 'auth-signup' ? 'signup' : 'signin'}
          onBack={() => setView('landing')}
          onStartLink={() => setView('auth-link')}
          onOpenLegal={setLegalDoc}
        />
        <LegalModal docType={legalDoc} onClose={() => setLegalDoc(null)} />
      </>
    );
  }

  if (view === 'docs') {
    return <DeveloperDocsView standalone onBack={() => setView('landing')} />;
  }

  return (
    <>
      <LandingPage
        isAuthenticated={Boolean(user)}
        onGetStarted={() => setView(user ? 'console' : 'auth-signup')}
        onSignIn={() => setView(user ? 'console' : 'auth-signin')}
        onOpenDocsPreview={() => setView('docs')}
        onOpenLegal={setLegalDoc}
      />
      <LegalModal docType={legalDoc} onClose={() => setLegalDoc(null)} />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AppProvider>
          <AppRouter />
        </AppProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
