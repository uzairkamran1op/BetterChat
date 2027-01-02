/**
 * Runtime-safe bridge for Capacitor Android native features (StatusBar, SplashScreen,
 * Push/Local Notifications, Back Button).
 *
 * Uses `window.Capacitor.Plugins` dynamically so ZERO Capacitor npm packages are required
 * inside the root Windows Electron `package.json`. Safe no-op on Windows and Web.
 */
import { isAndroidNative } from './platform';

type CapacitorPlugin = Record<string, (...args: unknown[]) => Promise<unknown>>;

function getPlugin(name: string): CapacitorPlugin | null {
  if (!isAndroidNative()) return null;
  const cap = (
    window as unknown as { Capacitor?: { Plugins?: Record<string, CapacitorPlugin> } }
  ).Capacitor;
  return cap?.Plugins?.[name] || null;
}

const PUSH_TOKEN_STORAGE_KEY = 'betterchat_android_fcm_token';
let initialized = false;
let notifSeq = 1;

export interface AndroidNotificationPayload {
  title: string;
  body: string;
  channelId?: 'betterchat_messages' | 'betterchat_calls';
  soundEnabled?: boolean;
}

export function getStoredAndroidPushToken(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(PUSH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Initializes native Android chrome, channels, push/local notifications, and back navigation.
 * Completely skipped on Windows Electron and Web browsers.
 */
export async function initAndroidNativeUI(): Promise<void> {
  if (!isAndroidNative() || initialized) return;
  initialized = true;

  // 1. Minimalist dark obsidian status bar matching BetterChat theme
  try {
    const statusBar = getPlugin('StatusBar');
    if (statusBar) {
      await statusBar.setBackgroundColor?.({ color: '#08080A' });
      await statusBar.setStyle?.({ style: 'DARK' });
    }
  } catch {
    // non-fatal
  }

  // 2. Hide native splash screen cleanly once React mounts
  try {
    const splash = getPlugin('SplashScreen');
    await splash?.hide?.({ fadeOutDuration: 200 });
  } catch {
    // non-fatal
  }

  // 3. Configure local notification channels for messages & calls
  try {
    const localNotifs = getPlugin('LocalNotifications');
    if (localNotifs) {
      await localNotifs.requestPermissions?.();
      await localNotifs.createChannel?.({
        id: 'betterchat_messages',
        name: 'Messages & Mentions',
        description: 'BetterChat direct messages, groups, and friend requests',
        importance: 4,
        visibility: 0,
        vibration: true,
      });
      await localNotifs.createChannel?.({
        id: 'betterchat_calls',
        name: 'Voice & Video Calls',
        description: 'Incoming BetterChat voice and video calls',
        importance: 5,
        visibility: 1,
        vibration: true,
      });
    }
  } catch {
    // non-fatal
  }

  // 4. Register for FCM Push Notifications when google-services.json is configured
  try {
    const push = getPlugin('PushNotifications');
    if (push) {
      await push.addListener?.('registration', (tokenObj: unknown) => {
        const value = (tokenObj as { value?: string })?.value;
        if (value) {
          try {
            localStorage.setItem(PUSH_TOKEN_STORAGE_KEY, value);
          } catch {
            // ignore storage errors
          }
        }
      });
      await push.addListener?.('registrationError', () => {
        // Happens cleanly if google-services.json has not been added yet
      });
      const perm = (await push.requestPermissions?.()) as { receive?: string } | undefined;
      if (perm?.receive === 'granted') {
        await push.register?.();
      }
    }
  } catch {
    // non-fatal: works without google-services.json via real-time Firestore local notifications
  }

  // 5. Handle hardware Back button without abruptly terminating app
  try {
    const appPlugin = getPlugin('App');
    if (appPlugin) {
      await appPlugin.addListener?.('backButton', (event: unknown) => {
        const canGoBack = Boolean((event as { canGoBack?: boolean })?.canGoBack);
        if (canGoBack) {
          window.history.back();
        } else {
          void appPlugin.minimizeApp?.();
        }
      });
    }
  } catch {
    // non-fatal
  }
}

/**
 * Triggers a native Android notification for incoming BetterChat messages/calls.
 * Automatically no-ops on Windows Electron and Web.
 */
export async function showAndroidNotification(
  payload: AndroidNotificationPayload,
): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    const localNotifs = getPlugin('LocalNotifications');
    if (!localNotifs) return;
    const id = notifSeq++;
    await localNotifs.schedule?.({
      notifications: [
        {
          id,
          title: payload.title.slice(0, 120),
          body: payload.body.slice(0, 240),
          channelId: payload.channelId || 'betterchat_messages',
          smallIcon: 'ic_stat_betterchat',
          iconColor: '#FFFFFF',
          schedule: { at: new Date(Date.now() + 100) },
          sound: payload.soundEnabled === false ? undefined : 'default',
        },
      ],
    });
  } catch {
    // non-fatal
  }
}
