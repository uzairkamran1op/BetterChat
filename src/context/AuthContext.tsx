import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  deleteDoc,
} from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import {
  clearE2eeSessionCaches,
  getOrCreateDeviceKeys,
  rotateDeviceKeys,
  type StoredDeviceKeyBundle,
} from '../lib/e2ee';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  storage,
} from '../lib/firebase';
import {
  DEFAULT_USER_SETTINGS,
  type PrivateAccount,
  type UserProfile,
  type UserSettings,
} from '../types';

export interface SignupPayload {
  fullName: string;
  username: string;
  email: string;
  password: string;
  avatarFile?: File | null;
}

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  profile: UserProfile | null;
  privateAccount: PrivateAccount | null;
  settings: UserSettings;
  deviceKeys: StoredDeviceKeyBundle | null;
  needsOnboarding: boolean;
  showWelcome: boolean;
  profileLoading: boolean;
  dismissWelcome: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signupWithEmail: (payload: SignupPayload) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  sendResetPassword: (email: string) => Promise<void>;
  completeOnboarding: (fullName: string, username: string) => Promise<void>;
  checkUsernameAvailable: (username: string) => Promise<boolean>;
  updateUserProfile: (patch: Partial<Pick<UserProfile, 'fullName' | 'username' | 'about' | 'customStatus' | 'statusVisibility' | 'avatarUrl' | 'bannerUrl'>>) => Promise<void>;
  updateUserSettings: (patch: Partial<UserSettings>) => Promise<void>;
  updateBlockedUsers: (blockedUserIds: string[]) => Promise<void>;
  rotateMyKeys: () => Promise<void>;
  logout: () => Promise<void>;
  deleteMyAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const LOCAL_PREFS_KEY = 'betterchat_local_prefs';

function loadLocalPrefs(): UserSettings {
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_KEY);
    if (!raw) return DEFAULT_USER_SETTINGS;
    return { ...DEFAULT_USER_SETTINGS, ...(JSON.parse(raw) as Partial<UserSettings>) };
  } catch {
    return DEFAULT_USER_SETTINGS;
  }
}

function saveLocalPrefs(prefs: UserSettings): void {
  try {
    localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

function detectPlatform(): 'windows' | 'android' | 'web' {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('electron') || ua.includes('windows')) return 'windows';
  if (ua.includes('android')) return 'android';
  return 'web';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateAccount, setPrivateAccount] = useState<PrivateAccount | null>(null);
  const [settings, setSettings] = useState<UserSettings>(() => loadLocalPrefs());
  const [deviceKeys, setDeviceKeys] = useState<StoredDeviceKeyBundle | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [showWelcome, setShowWelcome] = useState(false);
  const dismissedWelcomeUidsRef = useRef<Set<string>>(new Set());

  // Sync theme, accent, font size, reduced motion directly to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.setAttribute('data-accent', settings.accent);
    const scaleMap = { compact: '0.93', default: '1', large: '1.08' };
    root.style.setProperty('--bc-font-scale', scaleMap[settings.fontSize] || '1');
    if (settings.reducedMotion) {
      root.classList.add('reduced-motion');
    } else {
      root.classList.remove('reduced-motion');
    }
    saveLocalPrefs(settings);
  }, [settings]);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setProfile(null);
        setPrivateAccount(null);
        setDeviceKeys(null);
        setShowWelcome(false);
      }
    });
    return unsub;
  }, []);

  // Load user profile, private account, settings, and register E2EE device keys
  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;
    setProfileLoading(true);

    const profileRef = doc(db, 'users', uid);
    const unsubProfile = onSnapshot(
      profileRef,
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        } else {
          setProfile(null);
        }
        setProfileLoading(false);
      },
      (error) => {
        setProfileLoading(false);
        handleFirestoreError(error, OperationType.GET, `users/${uid}`);
      },
    );

    const privateRef = doc(db, 'users', uid, 'private', 'account');
    const unsubPrivate = onSnapshot(
      privateRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as PrivateAccount;
          setPrivateAccount(data);
          if (data.welcomeAnnouncementSeen === true) {
            setShowWelcome(false);
          } else if (user.emailVerified && !dismissedWelcomeUidsRef.current.has(uid)) {
            setShowWelcome(true);
          }
        } else {
          setPrivateAccount(null);
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, `users/${uid}/private/account`);
      },
    );

    const settingsRef = doc(db, 'users', uid, 'settings', 'preferences');
    const unsubSettings = onSnapshot(
      settingsRef,
      (snap) => {
        if (snap.exists()) {
          setSettings((prev) => ({ ...prev, ...(snap.data() as UserSettings) }));
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, `users/${uid}/settings/preferences`);
      },
    );

    return () => {
      unsubProfile();
      unsubPrivate();
      unsubSettings();
    };
  }, [authReady, user]);

  // Provision client-side Web Crypto E2EE key bundle + publish public key & presence
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !profile) return;
    let cancelled = false;

    const initSecurityAndPresence = async () => {
      try {
        const bundle = await getOrCreateDeviceKeys(user.uid);
        if (cancelled) return;
        setDeviceKeys(bundle);

        // Publish public keys if not yet published or rotated
        if (profile.publicIdentityKey !== bundle.publicIdentityKeyB64) {
          await updateDoc(doc(db, 'users', user.uid), {
            publicIdentityKey: bundle.publicIdentityKeyB64,
            publicSigningKey: bundle.publicSigningKeyB64,
            keyFingerprint: bundle.fingerprint,
            updatedAt: serverTimestamp(),
          });
        }

        // Register current device public record (never stores private keys)
        const deviceRef = doc(db, 'users', user.uid, 'devices', bundle.deviceId);
        const existingDev = await getDoc(deviceRef);
        const platform = detectPlatform();
        if (!existingDev.exists()) {
          await setDoc(deviceRef, {
            deviceId: bundle.deviceId,
            uid: user.uid,
            label:
              platform === 'windows'
                ? 'BetterChat Desktop (Windows)'
                : platform === 'android'
                  ? 'BetterChat Android'
                  : 'BetterChat Web Browser',
            platform,
            publicIdentityKey: bundle.publicIdentityKeyB64,
            publicSigningKey: bundle.publicSigningKeyB64,
            fingerprint: bundle.fingerprint,
            revoked: false,
            createdAt: serverTimestamp(),
            lastActiveAt: serverTimestamp(),
          });
        } else {
          await updateDoc(deviceRef, { lastActiveAt: serverTimestamp() });
        }

        // Set online presence (respects visibility setting)
        const visibleState =
          settings.showOnlineStatus && profile.statusVisibility !== 'invisible'
            ? profile.statusVisibility || 'online'
            : 'offline';
        await setDoc(
          doc(db, 'presence', user.uid),
          {
            uid: user.uid,
            state: visibleState,
            customStatus: profile.customStatus || '',
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } catch (err) {
        console.error('Failed to sync device E2EE keys or presence:', err);
      }
    };

    void initSecurityAndPresence();

    const handleVisibility = () => {
      if (!auth.currentUser) return;
      const nextState = document.hidden ? 'idle' : 'online';
      if (!settings.showOnlineStatus) return;
      void setDoc(
        doc(db, 'presence', auth.currentUser.uid),
        {
          uid: auth.currentUser.uid,
          state: nextState,
          customStatus: profile.customStatus || '',
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      ).catch(() => {});
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [authReady, user, profile?.uid, profile?.publicIdentityKey, profile?.statusVisibility, profile?.customStatus, settings.showOnlineStatus]);

  const checkUsernameAvailable = useCallback(async (rawUsername: string): Promise<boolean> => {
    const clean = rawUsername.trim().toLowerCase();
    if (clean.length < 3) return false;
    try {
      const snap = await getDoc(doc(db, 'usernames', clean));
      if (!snap.exists()) return true;
      return auth.currentUser ? snap.data().uid === auth.currentUser.uid : false;
    } catch {
      return false;
    }
  }, []);

  const createProfileDocuments = useCallback(
    async (
      firebaseUser: User,
      fullName: string,
      username: string,
      avatarUrl?: string,
      markWelcomePending = true,
    ) => {
      const usernameLower = username.trim().toLowerCase();
      const batch = writeBatch(db);

      const userRef = doc(db, 'users', firebaseUser.uid);
      const profilePayload: Record<string, unknown> = {
        uid: firebaseUser.uid,
        fullName: fullName.trim().slice(0, 80),
        username: username.trim().slice(0, 24),
        usernameLower,
        about: 'Hello, I am on BetterChat.',
        customStatus: '',
        statusVisibility: 'online',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (avatarUrl) profilePayload.avatarUrl = avatarUrl;
      batch.set(userRef, profilePayload);

      batch.set(doc(db, 'usernames', usernameLower), {
        uid: firebaseUser.uid,
        username: username.trim().slice(0, 24),
        createdAt: serverTimestamp(),
      });

      batch.set(doc(db, 'users', firebaseUser.uid, 'private', 'account'), {
        uid: firebaseUser.uid,
        email: firebaseUser.email || '',
        emailVerified: firebaseUser.emailVerified,
        blockedUserIds: [],
        welcomeShown: !markWelcomePending,
        welcomeAnnouncementSeen: !markWelcomePending,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'users', firebaseUser.uid, 'settings', 'preferences'), {
        ...DEFAULT_USER_SETTINGS,
        theme: settings.theme,
        accent: settings.accent,
        fontSize: settings.fontSize,
        updatedAt: serverTimestamp(),
      });

      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `users/${firebaseUser.uid}`);
      }
    },
    [settings.theme, settings.accent, settings.fontSize],
  );

  const signInWithGoogle = useCallback(async () => {
    await signInWithPopup(auth, googleProvider);
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  }, []);

  const signupWithEmail = useCallback(
    async ({ fullName, username, email, password, avatarFile }: SignupPayload) => {
      const cleanEmail = email.trim().toLowerCase();
      if (!cleanEmail.endsWith('@gmail.com')) {
        throw new Error('Only @gmail.com addresses are permitted during initial registration.');
      }

      const available = await checkUsernameAvailable(username);
      if (!available) {
        throw new Error('That username is already taken. Choose another username.');
      }

      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      await updateProfile(cred.user, { displayName: fullName.trim() });

      let avatarUrl: string | undefined;
      if (avatarFile) {
        try {
          const storageRef = ref(storage, `users/${cred.user.uid}/avatar_${Date.now()}`);
          await uploadBytes(storageRef, avatarFile);
          avatarUrl = await getDownloadURL(storageRef);
        } catch {
          // Optional avatar upload failure shouldn't block signup
        }
      }

      await createProfileDocuments(cred.user, fullName, username, avatarUrl, true);
      await sendEmailVerification(cred.user);
    },
    [checkUsernameAvailable, createProfileDocuments],
  );

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) throw new Error('No signed-in user.');
    await sendEmailVerification(auth.currentUser);
  }, []);

  const refreshVerificationStatus = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    const updatedUser = auth.currentUser;
    await updatedUser.getIdToken(true);
    setUser(Object.assign(Object.create(Object.getPrototypeOf(updatedUser)), updatedUser));
    if (updatedUser.emailVerified) {
      try {
        await updateDoc(doc(db, 'users', updatedUser.uid, 'private', 'account'), {
          emailVerified: true,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // private account doc may be created during onboarding
      }
      if (
        privateAccount &&
        privateAccount.welcomeAnnouncementSeen !== true &&
        !dismissedWelcomeUidsRef.current.has(updatedUser.uid)
      ) {
        setShowWelcome(true);
      }
      return true;
    }
    return false;
  }, [privateAccount]);

  const sendResetPassword = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim().toLowerCase());
  }, []);

  const completeOnboarding = useCallback(
    async (fullName: string, username: string) => {
      if (!auth.currentUser) throw new Error('You must be signed in.');
      const available = await checkUsernameAvailable(username);
      if (!available) throw new Error('Username is already taken.');
      await updateProfile(auth.currentUser, { displayName: fullName.trim() });
      await createProfileDocuments(
        auth.currentUser,
        fullName,
        username,
        auth.currentUser.photoURL || undefined,
        true,
      );
      if (!dismissedWelcomeUidsRef.current.has(auth.currentUser.uid)) {
        setShowWelcome(true);
      }
    },
    [checkUsernameAvailable, createProfileDocuments],
  );

  const dismissWelcome = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (uid) {
      dismissedWelcomeUidsRef.current.add(uid);
    }
    setShowWelcome(false);
    if (!uid) return;

    const persistSeen = async () => {
      await updateDoc(doc(db, 'users', uid, 'private', 'account'), {
        welcomeShown: true,
        welcomeAnnouncementSeen: true,
        welcomeAnnouncementSeenAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    };

    try {
      await persistSeen();
    } catch (firstError) {
      console.error('Failed to persist welcome announcement status, retrying once:', firstError);
      try {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 600));
        await persistSeen();
      } catch (retryError) {
        console.error('Retry failed for persisting welcome announcement status:', retryError);
      }
    }
  }, []);

  const updateUserProfile = useCallback(
    async (
      patch: Partial<
        Pick<
          UserProfile,
          | 'fullName'
          | 'username'
          | 'about'
          | 'customStatus'
          | 'statusVisibility'
          | 'avatarUrl'
          | 'bannerUrl'
        >
      >,
    ) => {
      if (!auth.currentUser || !profile) return;
      const uid = auth.currentUser.uid;
      const payload: Record<string, unknown> = { ...patch, updatedAt: serverTimestamp() };

      if (patch.username && patch.username.toLowerCase() !== profile.usernameLower) {
        const nextLower = patch.username.trim().toLowerCase();
        const available = await checkUsernameAvailable(nextLower);
        if (!available) throw new Error('Username is already taken.');

        const batch = writeBatch(db);
        batch.delete(doc(db, 'usernames', profile.usernameLower));
        batch.set(doc(db, 'usernames', nextLower), {
          uid,
          username: patch.username.trim(),
          createdAt: serverTimestamp(),
        });
        payload.username = patch.username.trim();
        payload.usernameLower = nextLower;
        batch.update(doc(db, 'users', uid), payload);
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
        }
        return;
      }

      try {
        await updateDoc(doc(db, 'users', uid), payload);
        if (patch.fullName) {
          await updateProfile(auth.currentUser, { displayName: patch.fullName.trim() });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
      }
    },
    [profile, checkUsernameAvailable],
  );

  const updateUserSettings = useCallback(async (patch: Partial<UserSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    if (!auth.currentUser) return;
    const uid = auth.currentUser.uid;
    try {
      await setDoc(
        doc(db, 'users', uid, 'settings', 'preferences'),
        {
          ...settings,
          ...patch,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/settings/preferences`);
    }
  }, [settings]);

  const updateBlockedUsers = useCallback(async (blockedUserIds: string[]) => {
    if (!auth.currentUser) return;
    const uid = auth.currentUser.uid;
    try {
      await updateDoc(doc(db, 'users', uid, 'private', 'account'), {
        blockedUserIds: blockedUserIds.slice(0, 200),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/private/account`);
    }
  }, []);

  const rotateMyKeys = useCallback(async () => {
    if (!auth.currentUser) return;
    const uid = auth.currentUser.uid;
    const newBundle = await rotateDeviceKeys(uid);
    setDeviceKeys(newBundle);
    await updateDoc(doc(db, 'users', uid), {
      publicIdentityKey: newBundle.publicIdentityKeyB64,
      publicSigningKey: newBundle.publicSigningKeyB64,
      keyFingerprint: newBundle.fingerprint,
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'users', uid, 'devices', newBundle.deviceId), {
      deviceId: newBundle.deviceId,
      uid,
      label: `BetterChat ${detectPlatform()} (Rotated)`,
      platform: detectPlatform(),
      publicIdentityKey: newBundle.publicIdentityKeyB64,
      publicSigningKey: newBundle.publicSigningKeyB64,
      fingerprint: newBundle.fingerprint,
      revoked: false,
      createdAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
    });
  }, []);

  const logout = useCallback(async () => {
    if (auth.currentUser) {
      try {
        await setDoc(
          doc(db, 'presence', auth.currentUser.uid),
          {
            uid: auth.currentUser.uid,
            state: 'offline',
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } catch {
        // non-blocking
      }
    }
    clearE2eeSessionCaches();
    await signOut(auth);
  }, []);

  const deleteMyAccount = useCallback(async () => {
    if (!auth.currentUser) return;
    const currentUser = auth.currentUser;
    const uid = currentUser.uid;
    if (profile?.usernameLower) {
      await deleteDoc(doc(db, 'usernames', profile.usernameLower)).catch(() => {});
    }
    await deleteDoc(doc(db, 'users', uid, 'private', 'account')).catch(() => {});
    await deleteDoc(doc(db, 'users', uid, 'settings', 'preferences')).catch(() => {});
    await deleteDoc(doc(db, 'presence', uid)).catch(() => {});
    await deleteDoc(doc(db, 'users', uid)).catch(() => {});
    dismissedWelcomeUidsRef.current.delete(uid);
    clearE2eeSessionCaches();
    await deleteUser(currentUser);
  }, [profile]);

  const needsOnboarding = Boolean(user && user.emailVerified && !profileLoading && !profile);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      authReady,
      profile,
      privateAccount,
      settings,
      deviceKeys,
      needsOnboarding,
      showWelcome,
      profileLoading,
      dismissWelcome,
      signInWithGoogle,
      loginWithEmail,
      signupWithEmail,
      resendVerificationEmail,
      refreshVerificationStatus,
      sendResetPassword,
      completeOnboarding,
      checkUsernameAvailable,
      updateUserProfile,
      updateUserSettings,
      updateBlockedUsers,
      rotateMyKeys,
      logout,
      deleteMyAccount,
    }),
    [
      user,
      authReady,
      profile,
      privateAccount,
      settings,
      deviceKeys,
      needsOnboarding,
      showWelcome,
      profileLoading,
      dismissWelcome,
      signInWithGoogle,
      loginWithEmail,
      signupWithEmail,
      resendVerificationEmail,
      refreshVerificationStatus,
      sendResetPassword,
      completeOnboarding,
      checkUsernameAvailable,
      updateUserProfile,
      updateUserSettings,
      updateBlockedUsers,
      rotateMyKeys,
      logout,
      deleteMyAccount,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
