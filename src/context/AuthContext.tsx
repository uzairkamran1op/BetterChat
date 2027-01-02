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
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  deleteDoc,
} from 'firebase/firestore';
import { selectPendingAnnouncementsForUser } from '../lib/announcementDelivery';
import {
  DEFAULT_APP_GLOBAL_CONFIG,
  isBootstrapOwnerEmail,
  isCallsCurrentlyRestricted,
  isMessagingCurrentlyRestricted,
  isModerationBlockingAccess,
  normalizeEmail,
  type AdminAnnouncement,
  type AdminRole,
  type AnnouncementReceipt,
  type AppGlobalConfig,
  type UserModeration,
} from '../types/admin';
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
} from '../lib/firebase';
import { uploadProfileMedia } from '../lib/firestoreService';
import { startPresenceSession, type PresenceController } from '../lib/presenceService';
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
  isAdmin: boolean;
  adminRole: AdminRole | null;
  appConfig: AppGlobalConfig;
  userModeration: UserModeration | null;
  isBlockedByModeration: boolean;
  messagingRestricted: boolean;
  callsRestricted: boolean;
  pendingAnnouncements: AdminAnnouncement[];
  dismissAnnouncement: (announcementId: string) => Promise<void>;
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
const USER_PREFS_KEY_PREFIX = 'betterchat_local_prefs_';

function getUserPrefsKey(uid: string): string {
  return `${USER_PREFS_KEY_PREFIX}${uid}`;
}

const VALID_THEMES = new Set(['dark', 'light']);
const VALID_ACCENTS = new Set(['mono', 'slate', 'emerald', 'cobalt', 'amber']);
const VALID_FONT_SIZES = new Set(['compact', 'default', 'large']);

function sanitizeUserSettings(
  raw?: Partial<UserSettings> | Record<string, unknown> | null,
): Omit<UserSettings, 'updatedAt'> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const asBool = (key: keyof UserSettings, fallback: boolean): boolean =>
    typeof input[key] === 'boolean' ? (input[key] as boolean) : fallback;

  return {
    theme:
      typeof input.theme === 'string' && VALID_THEMES.has(input.theme)
        ? (input.theme as UserSettings['theme'])
        : DEFAULT_USER_SETTINGS.theme,
    accent:
      typeof input.accent === 'string' && VALID_ACCENTS.has(input.accent)
        ? (input.accent as UserSettings['accent'])
        : DEFAULT_USER_SETTINGS.accent,
    fontSize:
      typeof input.fontSize === 'string' && VALID_FONT_SIZES.has(input.fontSize)
        ? (input.fontSize as UserSettings['fontSize'])
        : DEFAULT_USER_SETTINGS.fontSize,
    startupAnimation: asBool('startupAnimation', DEFAULT_USER_SETTINGS.startupAnimation),
    startupSound: asBool('startupSound', DEFAULT_USER_SETTINGS.startupSound),
    reducedMotion: asBool('reducedMotion', DEFAULT_USER_SETTINGS.reducedMotion),
    notificationSounds: asBool('notificationSounds', DEFAULT_USER_SETTINGS.notificationSounds),
    messageNotifications: asBool('messageNotifications', DEFAULT_USER_SETTINGS.messageNotifications),
    friendNotifications: asBool('friendNotifications', DEFAULT_USER_SETTINGS.friendNotifications),
    callNotifications: asBool('callNotifications', DEFAULT_USER_SETTINGS.callNotifications),
    readReceipts: asBool('readReceipts', DEFAULT_USER_SETTINGS.readReceipts),
    showOnlineStatus: asBool('showOnlineStatus', DEFAULT_USER_SETTINGS.showOnlineStatus),
    showLastSeen: asBool('showLastSeen', DEFAULT_USER_SETTINGS.showLastSeen),
    enhancedVoiceQuality: input.enhancedVoiceQuality === true,
  };
}

function loadGlobalVisualPrefs(): Partial<UserSettings> {
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      ...(typeof parsed.theme === 'string' && VALID_THEMES.has(parsed.theme)
        ? { theme: parsed.theme as UserSettings['theme'] }
        : {}),
      ...(typeof parsed.accent === 'string' && VALID_ACCENTS.has(parsed.accent)
        ? { accent: parsed.accent as UserSettings['accent'] }
        : {}),
      ...(typeof parsed.fontSize === 'string' && VALID_FONT_SIZES.has(parsed.fontSize)
        ? { fontSize: parsed.fontSize as UserSettings['fontSize'] }
        : {}),
      ...(typeof parsed.reducedMotion === 'boolean' ? { reducedMotion: parsed.reducedMotion } : {}),
    };
  } catch {
    return {};
  }
}

function loadLocalPrefs(uid?: string): UserSettings {
  const visual = loadGlobalVisualPrefs();
  if (!uid) {
    return sanitizeUserSettings({
      ...DEFAULT_USER_SETTINGS,
      ...visual,
      enhancedVoiceQuality: false,
    });
  }
  try {
    const raw = localStorage.getItem(getUserPrefsKey(uid));
    if (!raw) {
      return sanitizeUserSettings({
        ...DEFAULT_USER_SETTINGS,
        ...visual,
        enhancedVoiceQuality: false,
      });
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return sanitizeUserSettings({
      ...DEFAULT_USER_SETTINGS,
      ...visual,
      ...parsed,
      enhancedVoiceQuality: parsed.enhancedVoiceQuality === true,
    });
  } catch {
    return sanitizeUserSettings({
      ...DEFAULT_USER_SETTINGS,
      ...visual,
      enhancedVoiceQuality: false,
    });
  }
}

function saveLocalPrefs(prefs: UserSettings, uid?: string): void {
  const sanitized = sanitizeUserSettings(prefs);
  try {
    // Only share visual appearance prefs pre-login; keep account-specific prefs isolated per UID.
    localStorage.setItem(
      LOCAL_PREFS_KEY,
      JSON.stringify({
        theme: sanitized.theme,
        accent: sanitized.accent,
        fontSize: sanitized.fontSize,
        reducedMotion: sanitized.reducedMotion,
      }),
    );
    if (uid) {
      localStorage.setItem(getUserPrefsKey(uid), JSON.stringify(sanitized));
    }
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
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [appConfig, setAppConfig] = useState<AppGlobalConfig>(DEFAULT_APP_GLOBAL_CONFIG);
  const [userModeration, setUserModeration] = useState<UserModeration | null>(null);
  const [everyoneAnnouncements, setEveryoneAnnouncements] = useState<AdminAnnouncement[]>([]);
  const [targetedAnnouncements, setTargetedAnnouncements] = useState<AdminAnnouncement[]>([]);
  const [receiptsMap, setReceiptsMap] = useState<Record<string, AnnouncementReceipt>>({});
  const dismissedAnnIdsRef = useRef<Set<string>>(new Set());
  const deliveredWrittenRef = useRef<Set<string>>(new Set());
  const dismissedWelcomeUidsRef = useRef<Set<string>>(new Set());
  const presenceControllerRef = useRef<PresenceController | null>(null);
  const loadedPrefsUidRef = useRef<string | null>(null);
  const settingsRef = useRef<UserSettings>(settings);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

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
    // Only persist per-UID settings once that UID's preferences have been loaded
    saveLocalPrefs(settings, loadedPrefsUidRef.current || undefined);
  }, [settings]);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        loadedPrefsUidRef.current = null;
        setProfile(null);
        setPrivateAccount(null);
        setDeviceKeys(null);
        setShowWelcome(false);
        setAdminRole(null);
        setUserModeration(null);
        setEveryoneAnnouncements([]);
        setTargetedAnnouncements([]);
        setReceiptsMap({});
        dismissedAnnIdsRef.current.clear();
        deliveredWrittenRef.current.clear();
        setSettings(loadLocalPrefs());
      } else if (loadedPrefsUidRef.current !== firebaseUser.uid) {
        loadedPrefsUidRef.current = firebaseUser.uid;
        setSettings(loadLocalPrefs(firebaseUser.uid));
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

    const settingsRefDoc = doc(db, 'users', uid, 'settings', 'preferences');
    const unsubSettings = onSnapshot(
      settingsRefDoc,
      (snap) => {
        if (snap.exists()) {
          // Sanitize snapshot to drop unknown fields and default enhancedVoiceQuality OFF on legacy docs
          setSettings(sanitizeUserSettings(snap.data() as Record<string, unknown>));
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

  // Global appConfig listener (readable by all users, defaults cleanly when missing)
  useEffect(() => {
    const unsubConfig = onSnapshot(
      doc(db, 'appConfig', 'global'),
      (snap) => {
        if (snap.exists()) {
          const raw = snap.data() as Partial<AppGlobalConfig>;
          setAppConfig({
            ...DEFAULT_APP_GLOBAL_CONFIG,
            ...raw,
            featureFlags: {
              ...DEFAULT_APP_GLOBAL_CONFIG.featureFlags,
              ...(raw.featureFlags || {}),
            },
          });
        } else {
          setAppConfig(DEFAULT_APP_GLOBAL_CONFIG);
        }
      },
      () => {
        setAppConfig(DEFAULT_APP_GLOBAL_CONFIG);
      },
    );
    return () => unsubConfig();
  }, []);

  // Admin role verification (bootstrap owners + dynamic adminAllowlist / admins/{uid})
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      setAdminRole(null);
      return;
    }
    const emailLower = normalizeEmail(user.email);
    if (isBootstrapOwnerEmail(emailLower)) {
      setAdminRole('owner');
      return;
    }
    if (!emailLower) {
      setAdminRole(null);
      return;
    }

    let allowActive = false;
    let allowRole: AdminRole = 'admin';
    let uidActive = false;
    let uidRole: AdminRole = 'admin';

    const syncRole = () => {
      if (allowActive) setAdminRole(allowRole);
      else if (uidActive) setAdminRole(uidRole);
      else setAdminRole(null);
    };

    const unsubAllow = onSnapshot(
      doc(db, 'adminAllowlist', emailLower),
      (snap) => {
        const data = snap.data();
        allowActive = snap.exists() && data?.active === true;
        allowRole = data?.role === 'owner' ? 'owner' : 'admin';
        syncRole();
      },
      () => {
        allowActive = false;
        syncRole();
      },
    );

    const unsubRec = onSnapshot(
      doc(db, 'admins', user.uid),
      (snap) => {
        const data = snap.data();
        uidActive = snap.exists() && data?.active === true;
        uidRole = data?.role === 'owner' ? 'owner' : 'admin';
        syncRole();
      },
      () => {
        uidActive = false;
        syncRole();
      },
    );

    return () => {
      unsubAllow();
      unsubRec();
    };
  }, [authReady, user]);

  // Live moderation state listener + automatic force-logout when sessionRevokedAt is newer
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      setUserModeration(null);
      return;
    }
    const unsubMod = onSnapshot(
      doc(db, 'userModeration', user.uid),
      (snap) => {
        if (!snap.exists()) {
          setUserModeration(null);
          return;
        }
        const mod = snap.data() as UserModeration;
        setUserModeration(mod);

        const revokedMs = mod.sessionRevokedAt?.toMillis?.() || 0;
        const lastSignInMs = user.metadata.lastSignInTime
          ? Date.parse(user.metadata.lastSignInTime)
          : 0;
        if (
          revokedMs > 0 &&
          lastSignInMs > 0 &&
          revokedMs > lastSignInMs + 5000 &&
          !isBootstrapOwnerEmail(user.email)
        ) {
          void signOut(auth);
        }
      },
      () => {
        setUserModeration(null);
      },
    );
    return () => unsubMod();
  }, [authReady, user]);

  // Scoped one-time announcement listeners + permanent receipt tracking
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      setEveryoneAnnouncements([]);
      setTargetedAnnouncements([]);
      setReceiptsMap({});
      return;
    }
    const uid = user.uid;

    const unsubEveryone = onSnapshot(
      query(
        collection(db, 'announcements'),
        where('status', '==', 'sent'),
        where('audience', '==', 'everyone'),
        limit(25),
      ),
      (snap) => {
        setEveryoneAnnouncements(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminAnnouncement, 'id'>) })),
        );
      },
      () => setEveryoneAnnouncements([]),
    );

    const unsubTargeted = onSnapshot(
      query(
        collection(db, 'announcements'),
        where('status', '==', 'sent'),
        where('targetUids', 'array-contains', uid),
        limit(25),
      ),
      (snap) => {
        setTargetedAnnouncements(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminAnnouncement, 'id'>) })),
        );
      },
      () => setTargetedAnnouncements([]),
    );

    const unsubReceipts = onSnapshot(
      collection(db, 'users', uid, 'announcementReceipts'),
      (snap) => {
        const next: Record<string, AnnouncementReceipt> = {};
        snap.docs.forEach((d) => {
          const rec = d.data() as AnnouncementReceipt;
          next[rec.announcementId || d.id] = rec;
        });
        setReceiptsMap(next);
      },
      () => setReceiptsMap({}),
    );

    return () => {
      unsubEveryone();
      unsubTargeted();
      unsubReceipts();
    };
  }, [authReady, user]);

  const pendingAnnouncements = useMemo(() => {
    const uid = user?.uid || '';
    if (!uid) return [];
    const byId = new Map<string, AdminAnnouncement>();
    everyoneAnnouncements.forEach((a) => byId.set(a.id, a));
    targetedAnnouncements.forEach((a) => byId.set(a.id, a));
    return selectPendingAnnouncementsForUser({
      uid,
      announcements: Array.from(byId.values()),
      receiptsByAnnouncementId: receiptsMap,
    }).filter((a) => !dismissedAnnIdsRef.current.has(a.id));
  }, [user?.uid, everyoneAnnouncements, targetedAnnouncements, receiptsMap]);

  // Mark pending announcements as 'delivered' once surfaced to an online client
  useEffect(() => {
    const uid = user?.uid;
    if (!uid || pendingAnnouncements.length === 0) return;
    pendingAnnouncements.forEach((ann) => {
      if (receiptsMap[ann.id] || deliveredWrittenRef.current.has(ann.id)) return;
      deliveredWrittenRef.current.add(ann.id);
      void setDoc(doc(db, 'users', uid, 'announcementReceipts', ann.id), {
        announcementId: ann.id,
        uid,
        status: 'delivered',
        deliveredAt: serverTimestamp(),
      }).catch(() => {
        deliveredWrittenRef.current.delete(ann.id);
      });
    });
  }, [user?.uid, pendingAnnouncements, receiptsMap]);

  const dismissAnnouncement = useCallback(async (announcementId: string) => {
    const uid = auth.currentUser?.uid;
    if (!uid || !announcementId) return;
    dismissedAnnIdsRef.current.add(announcementId);
    // Optimistically reflect seen status locally
    setReceiptsMap((prev) => ({
      ...prev,
      [announcementId]: {
        announcementId,
        uid,
        status: 'seen',
        deliveredAt: prev[announcementId]?.deliveredAt || null,
        seenAt: null,
      },
    }));
    const ref = doc(db, 'users', uid, 'announcementReceipts', announcementId);
    const existing = receiptsMap[announcementId];
    if (existing?.status === 'seen') return;
    const persistSeen = () =>
      existing
        ? updateDoc(ref, {
            status: 'seen',
            seenAt: serverTimestamp(),
          })
        : setDoc(ref, {
            announcementId,
            uid,
            status: 'seen',
            deliveredAt: serverTimestamp(),
            seenAt: serverTimestamp(),
          });
    try {
      await persistSeen();
    } catch {
      await persistSeen().catch(() => {});
    }
  }, [receiptsMap]);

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

        // Start or update multi-session heartbeat presence (respects visibility setting)
        const desiredState = (profile.statusVisibility || 'online') as
          | 'online'
          | 'idle'
          | 'dnd'
          | 'invisible';
        if (!presenceControllerRef.current) {
          presenceControllerRef.current = startPresenceSession({
            uid: user.uid,
            initialState: desiredState,
            customStatus: profile.customStatus || '',
            showOnlineStatus: settings.showOnlineStatus,
            platform,
          });
        } else {
          await presenceControllerRef.current.setDesiredState(
            settings.showOnlineStatus ? desiredState : 'invisible',
            profile.customStatus || '',
          );
        }
      } catch (err) {
        console.error('Failed to sync device E2EE keys or presence:', err);
      }
    };

    void initSecurityAndPresence();

    return () => {
      cancelled = true;
    };
  }, [authReady, user, profile?.uid, profile?.publicIdentityKey, profile?.statusVisibility, profile?.customStatus, settings.showOnlineStatus]);

  // Clean up presence session when user signs out or component unmounts, and handle Electron before-quit
  useEffect(() => {
    if (!authReady || !user) {
      presenceControllerRef.current?.stop();
      presenceControllerRef.current = null;
      return;
    }

    const desktopBridge = (
      window as unknown as {
        betterchatDesktop?: {
          onBeforeQuit?: (cb: () => void) => () => void;
          signalCleanupDone?: () => void;
        };
      }
    ).betterchatDesktop;

    const unsubQuit = desktopBridge?.onBeforeQuit?.(() => {
      const controller = presenceControllerRef.current;
      presenceControllerRef.current = null;
      if (!controller) {
        desktopBridge?.signalCleanupDone?.();
        return;
      }
      void controller
        .markOfflineAndStop()
        .catch(() => {})
        .finally(() => {
          desktopBridge?.signalCleanupDone?.();
        });
    });

    return () => {
      unsubQuit?.();
    };
  }, [authReady, user]);

  useEffect(() => {
    return () => {
      presenceControllerRef.current?.stop();
      presenceControllerRef.current = null;
    };
  }, []);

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
        ...sanitizeUserSettings({
          ...DEFAULT_USER_SETTINGS,
          theme: settings.theme,
          accent: settings.accent,
          fontSize: settings.fontSize,
        }),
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
          avatarUrl = await uploadProfileMedia(cred.user.uid, avatarFile, 'avatar');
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
    const nextSettings = sanitizeUserSettings({
      ...settingsRef.current,
      ...patch,
    });
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    const uid = auth.currentUser?.uid;
    saveLocalPrefs(nextSettings, uid);
    if (!uid) return;
    try {
      await setDoc(doc(db, 'users', uid, 'settings', 'preferences'), {
        ...nextSettings,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/settings/preferences`);
    }
  }, []);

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
    if (presenceControllerRef.current) {
      const controller = presenceControllerRef.current;
      presenceControllerRef.current = null;
      await controller.markOfflineAndStop().catch(() => {});
    } else if (auth.currentUser) {
      try {
        await setDoc(
          doc(db, 'presence', auth.currentUser.uid),
          {
            uid: auth.currentUser.uid,
            state: 'offline',
            lastHeartbeatMs: Date.now(),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } catch {
        // non-blocking
      }
    }
    clearE2eeSessionCaches();
    loadedPrefsUidRef.current = null;
    setSettings(loadLocalPrefs());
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
    if (presenceControllerRef.current) {
      await presenceControllerRef.current.markOfflineAndStop().catch(() => {});
      presenceControllerRef.current = null;
    }
    await deleteDoc(doc(db, 'presence', uid)).catch(() => {});
    await deleteDoc(doc(db, 'users', uid)).catch(() => {});
    dismissedWelcomeUidsRef.current.delete(uid);
    clearE2eeSessionCaches();
    await deleteUser(currentUser);
  }, [profile]);

  const needsOnboarding = Boolean(user && user.emailVerified && !profileLoading && !profile);
  const isAdmin = Boolean(user && user.emailVerified && adminRole !== null);
  const isBlockedByModeration = Boolean(user && !isAdmin && isModerationBlockingAccess(userModeration));
  const messagingRestricted = Boolean(!isAdmin && isMessagingCurrentlyRestricted(userModeration));
  const callsRestricted = Boolean(!isAdmin && isCallsCurrentlyRestricted(userModeration));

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
      isAdmin,
      adminRole,
      appConfig,
      userModeration,
      isBlockedByModeration,
      messagingRestricted,
      callsRestricted,
      pendingAnnouncements,
      dismissAnnouncement,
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
      isAdmin,
      adminRole,
      appConfig,
      userModeration,
      isBlockedByModeration,
      messagingRestricted,
      callsRestricted,
      pendingAnnouncements,
      dismissAnnouncement,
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
