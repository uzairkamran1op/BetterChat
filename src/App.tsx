/**
 * BetterChat — Made by Uzair
 * The OG Developer: Uzair
 */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthScreen } from './components/auth/AuthScreen';
import { OnboardingScreen } from './components/auth/OnboardingScreen';
import { VerifyEmailScreen } from './components/auth/VerifyEmailScreen';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { DesktopStorageSetupModal } from './components/desktop/DesktopStorageSetupModal';
import { MainWorkspace } from './components/shell/MainWorkspace';
import { StartupScreen } from './components/startup/StartupScreen';
import { WelcomeModal } from './components/startup/WelcomeModal';
import { UpdateModal } from './components/updater/UpdateModal';
import { AuthProvider, useAuth } from './context/AuthContext';
import { UpdaterProvider } from './context/UpdaterContext';

function BetterChatRouter() {
  const {
    user,
    authReady,
    profile,
    settings,
    needsOnboarding,
    showWelcome,
    profileLoading,
    dismissWelcome,
    updateUserSettings,
  } = useAuth();

  const [startupDone, setStartupDone] = useState(!settings.startupAnimation);

  if (!startupDone) {
    return (
      <StartupScreen
        soundEnabled={settings.startupSound}
        animationEnabled={settings.startupAnimation}
        onToggleSound={() => void updateUserSettings({ startupSound: !settings.startupSound })}
        onComplete={() => setStartupDone(true)}
      />
    );
  }

  if (!authReady || (user && user.emailVerified && profileLoading && !profile)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bc-canvas)] text-[var(--bc-text)]">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--bc-text-muted)]" />
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthScreen />
        <UpdateModal />
      </>
    );
  }

  if (!user.emailVerified) {
    return (
      <>
        <VerifyEmailScreen />
        <UpdateModal />
      </>
    );
  }

  if (needsOnboarding) {
    return <OnboardingScreen />;
  }

  return (
    <>
      <MainWorkspace />
      {profile && (
        <WelcomeModal
          isOpen={showWelcome}
          userId={profile.uid}
          soundEnabled={settings.startupSound}
          onClose={() => void dismissWelcome()}
        />
      )}
      <DesktopStorageSetupModal enabled={Boolean(profile) && !showWelcome} />
      <UpdateModal />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <UpdaterProvider>
        <AuthProvider>
          <BetterChatRouter />
        </AuthProvider>
      </UpdaterProvider>
    </ErrorBoundary>
  );
}
