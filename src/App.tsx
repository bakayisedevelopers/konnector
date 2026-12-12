import React, { useState } from 'react';
import { AuthView } from './components/AuthView.tsx';
import { DashboardShell } from './components/dashboard/DashboardShell.tsx';
import { DeveloperDocsView } from './components/dashboard/DeveloperDocsView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { LegalModal } from './components/LegalModal.tsx';
import { OnboardingWizard } from './components/OnboardingWizard.tsx';
import { SuperAdminView } from './components/dashboard/SuperAdminView.tsx';
import { AppProvider, useApp } from './contexts/AppContext.tsx';
import { ThemeProvider } from './contexts/ThemeContext.tsx';

type ViewMode = 'landing' | 'auth-signin' | 'auth-signup' | 'docs' | 'console';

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
        <div className="min-h-screen grid place-items-center bg-stone-50 p-6 dark:bg-zinc-950">
          <div className="max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
            <h1 className="text-lg font-semibold">Administrator access required</h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">This portal is restricted to Konnector platform administrators.</p>
            <button type="button" onClick={() => void logout()} className="mt-4 rounded-lg bg-lime-400 px-4 py-2 text-sm font-semibold text-slate-950">Sign out</button>
          </div>
        </div>
      );
    }
    return <SuperAdminView />;
  }

  // If authenticated and user requested console (or signed in from auth screen)
  if (user && (view === 'console' || view === 'auth-signin' || view === 'auth-signup')) {
    if (workspaces.length === 0) {
      return <OnboardingWizard />;
    }
    return <DashboardShell onBackToLanding={() => setView('landing')} />;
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
        </AppProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
