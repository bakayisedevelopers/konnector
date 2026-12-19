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
import { BakayiseMigrationCallbackView } from './components/BakayiseMigrationCallbackView.tsx';
import { BakayiseMigrationNotice } from './components/BakayiseMigrationNotice.tsx';
import { AppProvider, useApp } from './contexts/AppContext.tsx';
import { ThemeProvider } from './contexts/ThemeContext.tsx';
import { BAKAYISE_CALLBACK_PATH, BAKAYISE_MIGRATION_CALLBACK_PATH, returnToProductHome } from './lib/bakayiseBroker.ts';
import { isDashboardRoute } from './lib/dashboardRoutes.ts';

type ViewMode = 'landing' | 'auth-signin' | 'auth-signup' | 'docs' | 'console';

function AppRouter() {
  const {
    authReady,
    user,
    workspaces,
    isSuperAdmin,
    logout,
    workspaceLinkRequestId,
    workspaceLinkRequestStatus,
    dismissWorkspaceLinkRequest,
    refreshWorkspaces,
  } = useApp();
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
  const isDirectDashboardRoute = isDashboardRoute(pathname);
  if (pathname === BAKAYISE_CALLBACK_PATH) {
    return (
      <BakayiseCallbackView
        onComplete={(returnTo) => { returnToProductHome(returnTo || '/'); setView('console'); }}
        onNeedsExistingAccountLink={() => { returnToProductHome(); setView('auth-signin'); }}
        onBack={() => { returnToProductHome(); setView('auth-signin'); }}
      />
    );
  }
  if (pathname === BAKAYISE_MIGRATION_CALLBACK_PATH) return <BakayiseMigrationCallbackView />;
  if (isAdminPortal) {
    if (!user) {
      return (
        <AuthView
          initialMode="signin"
          allowSignup={false}
          allowSharedAccountSignIn
          sharedAccountButtonLabel="Sign In"
          showBackButton={false}
          onBack={() => {}}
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

  if (workspaceLinkRequestId && !user) {
    return (
      <main className="min-h-screen bg-stone-50 px-4 py-8 dark:bg-zinc-950">
        <div className="mx-auto mb-5 max-w-xl rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm leading-6 text-sky-950 dark:border-sky-300/15 dark:bg-sky-300/10 dark:text-sky-100">
          Sign in to Konnector with the account that has access to the requested internal workspace. Workspace ID: <code className="break-all font-mono">{workspaceLinkRequestId}</code>
        </div>
        <AuthView initialMode="signin" allowSignup={false} onBack={dismissWorkspaceLinkRequest} onOpenLegal={setLegalDoc} />
        <LegalModal docType={legalDoc} onClose={() => setLegalDoc(null)} />
      </main>
    );
  }

  if (workspaceLinkRequestId && user && workspaceLinkRequestStatus) {
    const isChecking = workspaceLinkRequestStatus === 'checking';
    const failedToCheck = workspaceLinkRequestStatus === 'error';
    return (
      <main className="grid min-h-screen place-items-center bg-stone-50 p-5 dark:bg-zinc-950">
        <section className="w-full max-w-xl rounded-3xl border border-amber-200 bg-white p-7 shadow-sm dark:border-amber-300/15 dark:bg-zinc-900 sm:p-9" aria-live="polite">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-700 dark:text-amber-300">Workspace access</p>
          <h1 className="mt-2 text-xl font-bold text-slate-950 dark:text-white">
            {isChecking ? 'Checking workspace access…' : failedToCheck ? 'Could not verify workspace access' : 'This account cannot open the requested workspace'}
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">
            Requested workspace: <code className="break-all font-mono">{workspaceLinkRequestId}</code>
          </p>
          {!isChecking && (
            <>
              <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">
                {failedToCheck
                  ? 'Konnector could not read your workspace memberships. Retry the check or continue to your existing workspaces.'
                  : 'The signed-in Konnector account has no membership for this workspace. Konnector has not switched to another workspace or changed any permissions.'}
              </p>
              <div className="mt-4 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600 dark:bg-white/5 dark:text-slate-300">
                Current Konnector Firebase UID: <code className="break-all font-mono">{user.uid}</code>
                <span className="mt-1 block">Compare it with “Admin Firebase UID” in Admin → Internal WhatsApp diagnostics. The account IDs must match for this existing membership to apply.</span>
              </div>
            </>
          )}
          {isChecking && <p className="mt-3 text-sm text-slate-500">Checking this account’s authorized memberships. No workspace access is being granted.</p>}
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            {!isChecking && (
              <button type="button" onClick={() => void refreshWorkspaces()} className="rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white dark:bg-lime-300 dark:text-slate-950">Try again</button>
            )}
            <button type="button" onClick={dismissWorkspaceLinkRequest} className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 dark:border-white/15 dark:text-slate-200">Continue to my workspaces</button>
            {!isChecking && (
              <button type="button" onClick={() => void logout()} className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 dark:border-white/15 dark:text-slate-200">Sign out to switch account</button>
            )}
          </div>
          {workspaceLinkRequestStatus === 'unavailable' && workspaces.length > 0 && (
            <p className="mt-5 text-xs text-slate-500">Your existing workspaces remain available after you dismiss this request.</p>
          )}
        </section>
      </main>
    );
  }

  // If authenticated and user requested console (or signed in from auth screen)
  // A signed-in user opening the product root should resume the dashboard at
  // Overview. The DashboardShell already treats an unqualified route as Overview.
  const isAuthenticatedHomeRoute = pathname === '/';
  if (user && (isDirectDashboardRoute || isAuthenticatedHomeRoute || view === 'console' || view === 'auth-signin' || view === 'auth-signup')) {
    if (workspaces.length === 0) {
      return <OnboardingWizard />;
    }
    return <DashboardShell onBackToLanding={() => { window.history.pushState({}, '', '/overview'); setView('console'); }} />;
  }

  if (isDirectDashboardRoute && !user) {
    return <>
      <AuthView initialMode="signin" onBack={() => { window.history.pushState({}, '', '/'); setView('landing'); }} onOpenLegal={setLegalDoc} />
      <LegalModal docType={legalDoc} onClose={() => setLegalDoc(null)} />
    </>;
  }

  if (view === 'auth-signin' || view === 'auth-signup') {
    return (
      <>
        <AuthView
          initialMode={view === 'auth-signup' ? 'signup' : 'signin'}
          onBack={() => setView('landing')}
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
          <BakayiseMigrationNotice />
        </AppProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
