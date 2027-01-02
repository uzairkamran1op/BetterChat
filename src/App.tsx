/**
 * BetterChat — Made by Uzair
 * The OG Developer: Uzair
 */
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { initAndroidNativeUI } from './lib/androidBridge';
import { AuthScreen } from './components/auth/AuthScreen';
import { OnboardingScreen } from './components/auth/OnboardingScreen';
import { VerifyEmailScreen } from './components/auth/VerifyEmailScreen';
import { BannedScreen } from './components/common/BannedScreen';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { MaintenanceScreen } from './components/common/MaintenanceScreen';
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
    isAdmin,
    appConfig,
    userModeration,
    isBlockedByModeration,
    dismissWelcome,
    updateUserSettings,
    logout,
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

  if (appConfig.maintenanceMode && !isAdmin) {
    return <MaintenanceScreen config={appConfig} onSignOut={() => void logout()} />;
  }

  if (isBlockedByModeration && userModeration) {
    return <BannedScreen moderation={userModeration} onSignOut={() => void logout()} />;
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
  useEffect(() => {
    void initAndroidNativeUI();
  }, []);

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
