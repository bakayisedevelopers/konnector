import React, { useState } from 'react';
import { AuthView } from './components/AuthView.tsx';
import { DashboardShell } from './components/dashboard/DashboardShell.tsx';
import { DeveloperDocsView } from './components/dashboard/DeveloperDocsView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { LegalModal } from './components/LegalModal.tsx';
import { OnboardingWizard } from './components/OnboardingWizard.tsx';
import { AppProvider, useApp } from './contexts/AppContext.tsx';
import { ThemeProvider } from './contexts/ThemeContext.tsx';

type ViewMode = 'landing' | 'auth-signin' | 'auth-signup' | 'docs' | 'console';

function AppRouter() {
  const { authReady, user, workspaces } = useApp();
  const [view, setView] = useState<ViewMode>('landing');
  const [legalDoc, setLegalDoc] = useState<'privacy' | 'terms' | null>(null);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-sm font-medium text-slate-500">Initializing Konnector...</div>
      </div>
    );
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
