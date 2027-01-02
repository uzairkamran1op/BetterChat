import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  fullNameSchema,
  gmailSchema,
  passwordSchema,
  usernameSchema,
  validateUploadFile,
} from '../../lib/validation';
import { AUTH_BACKDROP_IMAGE, BETTERCHAT_BRAND } from '../../types';
import { BetterChatLogo } from '../common/BetterChatLogo';

type AuthMode = 'login' | 'register' | 'reset';

function friendlyAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('auth/email-already-in-use')) return 'An account with this Gmail address already exists.';
  if (msg.includes('auth/invalid-credential') || msg.includes('auth/wrong-password')) {
    return 'Incorrect email or password. Double-check your credentials.';
  }
  if (msg.includes('auth/user-not-found')) return 'No BetterChat account found for this email.';
  if (msg.includes('auth/too-many-requests')) return 'Too many attempts. Please wait a moment and try again.';
  if (msg.includes('auth/popup-closed-by-user')) return 'Google sign-in window was closed before completing.';
  if (msg.includes('auth/operation-not-allowed')) {
    return 'Email/Password sign-in is not yet enabled in the Firebase Console. Use Continue with Google, or enable Email/Password under Firebase Console → Authentication → Sign-in method.';
  }
  if (msg.includes('auth/network-request-failed')) return 'Network connection failed. Check your internet connection.';
  return msg.replace(/^Firebase:\s*/i, '');
}

export function AuthScreen() {
  const {
    signInWithGoogle,
    loginWithEmail,
    signupWithEmail,
    sendResetPassword,
    checkUsernameAvailable,
    appConfig,
  } = useAuth();

  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== 'register') return;
    const clean = username.trim();
    if (!usernameSchema.safeParse(clean).success) {
      setUsernameStatus('idle');
      return;
    }
    setUsernameStatus('checking');
    const timer = window.setTimeout(async () => {
      const ok = await checkUsernameAvailable(clean);
      setUsernameStatus(ok ? 'available' : 'taken');
    }, 350);
    return () => window.clearTimeout(timer);
  }, [username, mode, checkUsernameAvailable]);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const handleGoogle = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (mode === 'reset') {
      const parsed = gmailSchema.safeParse(email);
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message || 'Enter a valid Gmail address.');
        return;
      }
      setSubmitting(true);
      try {
        await sendResetPassword(parsed.data);
        setNotice('Password reset link sent. Check your Gmail inbox.');
      } catch (err) {
        setError(friendlyAuthError(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === 'login') {
      if (!email.trim() || !password) {
        setError('Enter both your email address and password.');
        return;
      }
      setSubmitting(true);
      try {
        await loginWithEmail(email, password);
      } catch (err) {
        setError(friendlyAuthError(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Registration validation
    if (appConfig.disableRegistrations) {
      return setError('New account registrations are temporarily paused by an administrator.');
    }
    const nameRes = fullNameSchema.safeParse(fullName);
    if (!nameRes.success) return setError(nameRes.error.issues[0].message);

    const userRes = usernameSchema.safeParse(username);
    if (!userRes.success) return setError(userRes.error.issues[0].message);
    if (usernameStatus === 'taken') return setError('That username is already taken.');

    const emailRes = gmailSchema.safeParse(email);
    if (!emailRes.success) return setError(emailRes.error.issues[0].message);

    const passRes = passwordSchema.safeParse(password);
    if (!passRes.success) return setError(passRes.error.issues[0].message);

    if (password !== confirmPassword) return setError('Passwords do not match.');

    if (avatarFile) {
      const fileErr = validateUploadFile(avatarFile);
      if (fileErr) return setError(fileErr);
    }

    setSubmitting(true);
    try {
      await signupWithEmail({
        fullName: nameRes.data,
        username: userRes.data,
        email: emailRes.data,
        password,
        avatarFile,
      });
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full grid grid-cols-1 lg:grid-cols-12 bg-[var(--bc-canvas)] text-[var(--bc-text)]">
      {/* Left architectural brand panel */}
      <div className="hidden lg:flex lg:col-span-6 xl:col-span-7 relative overflow-hidden bg-[#08080A] text-white flex-col justify-between p-12 border-r border-zinc-900">
        <img
          src={AUTH_BACKDROP_IMAGE}
          alt="Obsidian architectural monolith"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#08080A] via-[#08080A]/55 to-[#08080A]/75" />

        <div className="relative z-10 flex items-center gap-3">
          <BetterChatLogo size={32} />
          <span className="font-display font-semibold text-xl tracking-tight">
            {BETTERCHAT_BRAND.name}
          </span>
        </div>

        <div className="relative z-10 max-w-lg space-y-5">
          <h1 className="font-display text-4xl xl:text-5xl font-semibold tracking-tight leading-[1.08] text-balance">
            Private communication, built with architectural precision.
          </h1>
          <p className="text-base text-zinc-300 leading-relaxed">
            Direct messages secured with client-side Web Crypto encryption, friends, groups,
            community servers, and WebRTC voice and video calls — all synced through Firebase.
          </p>
          <div className="pt-2 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
            <span>End-to-end encrypted DMs</span>
            <span aria-hidden="true">·</span>
            <span>Real-time Firestore sync</span>
            <span aria-hidden="true">·</span>
            <span>WebRTC calling</span>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between text-xs text-zinc-400">
          <span>{BETTERCHAT_BRAND.name} · {BETTERCHAT_BRAND.tagline}</span>
          <span>{BETTERCHAT_BRAND.creatorCredit}</span>
        </div>
      </div>

      {/* Right authentication panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between p-6 sm:p-10 lg:p-12 overflow-y-auto">
        <div className="flex lg:hidden items-center justify-between mb-8">
          <div className="flex items-center gap-2.5">
            <BetterChatLogo size={28} />
            <span className="font-display font-semibold text-lg tracking-tight">
              {BETTERCHAT_BRAND.name}
            </span>
          </div>
          <span className="text-xs text-[var(--bc-text-muted)]">{BETTERCHAT_BRAND.tagline}</span>
        </div>

        <div className="w-full max-w-md mx-auto my-auto space-y-7">
          <div className="space-y-2">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
              {mode === 'login' && 'Sign in to BetterChat'}
              {mode === 'register' && 'Create your account'}
              {mode === 'reset' && 'Reset your password'}
            </h2>
            <p className="text-sm text-[var(--bc-text-secondary)]">
              {mode === 'login' && 'Welcome back. Enter your credentials or continue with Google.'}
              {mode === 'register' && 'Use an @gmail.com address. You will verify your email before entering.'}
              {mode === 'reset' && 'We will send a real password reset link to your Gmail address.'}
            </p>
          </div>

          {mode !== 'reset' && (
            <div className="space-y-4">
              <button
                type="button"
                onClick={handleGoogle}
                disabled={submitting}
                className="w-full flex items-center justify-center gap-3 py-2.5 px-4 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-[var(--bc-text)] text-sm font-medium hover:bg-[var(--bc-surface-muted)] transition-colors cursor-pointer disabled:opacity-50"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.8C6.2 7.2 8.9 5 12 5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.6l3.7 2.9c2.2-2 3.7-5 3.7-8.7z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.3 14.8c-.2-.8-.4-1.8-.4-2.8s.2-2 .4-2.8L1.6 6.4C.6 8.3 0 10.1 0 12s.6 3.7 1.6 5.6l3.7-2.8z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.8-2.1-6.7-5l-3.7 2.8C3.5 20.4 7.4 23 12 23z"
                  />
                </svg>
                <span>Continue with Google</span>
              </button>

              <div className="flex items-center gap-3 text-xs text-[var(--bc-text-muted)]">
                <div className="flex-1 h-px bg-[var(--bc-border)]" />
                <span>or with Gmail</span>
                <div className="flex-1 h-px bg-[var(--bc-border)]" />
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs leading-relaxed">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-xs leading-relaxed">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--bc-text-secondary)]">
                      Full name
                    </label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Uzair Ahmed"
                      maxLength={80}
                      required
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-sm focus:outline-none focus:border-[var(--bc-accent)] transition-colors"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-[var(--bc-text-secondary)]">
                        Username
                      </label>
                      {usernameStatus === 'checking' && (
                        <span className="text-[11px] text-[var(--bc-text-muted)]">Checking…</span>
                      )}
                      {usernameStatus === 'available' && (
                        <span className="text-[11px] text-emerald-500">Available</span>
                      )}
                      {usernameStatus === 'taken' && (
                        <span className="text-[11px] text-rose-500">Taken</span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                      placeholder="uzair_og"
                      maxLength={24}
                      required
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-sm font-mono focus:outline-none focus:border-[var(--bc-accent)] transition-colors"
                    />
                  </div>
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--bc-text-secondary)]">
                Gmail address
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@gmail.com"
                maxLength={180}
                required
                className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-sm focus:outline-none focus:border-[var(--bc-accent)] transition-colors"
              />
            </div>

            {mode !== 'reset' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[var(--bc-text-secondary)]">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      className="text-xs text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] transition-colors cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'Min 8 chars, 1 uppercase, 1 number' : 'Enter password'}
                    maxLength={128}
                    required
                    className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-sm focus:outline-none focus:border-[var(--bc-accent)] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--bc-text-muted)] hover:text-[var(--bc-text)] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'register' && (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--bc-text-secondary)]">
                    Confirm password
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat password"
                    maxLength={128}
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-surface)] text-sm focus:outline-none focus:border-[var(--bc-accent)] transition-colors"
                  />
                </div>

                <label className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl border border-dashed border-[var(--bc-border)] bg-[var(--bc-surface)] hover:bg-[var(--bc-surface-muted)] transition-colors cursor-pointer">
                  <Upload className="w-4 h-4 text-[var(--bc-text-muted)] shrink-0" />
                  <span className="text-xs text-[var(--bc-text-secondary)] truncate">
                    {avatarFile ? avatarFile.name : 'Optional profile picture (PNG, JPG, WebP)'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => setAvatarFile(e.target.files?.[0] || null)}
                  />
                </label>
              </>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>
                    {mode === 'login' && 'Sign in'}
                    {mode === 'register' && 'Create account'}
                    {mode === 'reset' && 'Send reset link'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <div className="pt-2 text-center text-sm text-[var(--bc-text-secondary)]">
            {mode === 'login' && !appConfig.disableRegistrations && (
              <>
                New to BetterChat?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className="font-medium text-[var(--bc-text)] hover:underline cursor-pointer"
                >
                  Create an account
                </button>
              </>
            )}
            {mode === 'login' && appConfig.disableRegistrations && (
              <span className="text-xs text-[var(--bc-text-muted)]">
                New registrations are temporarily paused.
              </span>
            )}
            {mode === 'register' && (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-medium text-[var(--bc-text)] hover:underline cursor-pointer"
                >
                  Sign in
                </button>
              </>
            )}
            {mode === 'reset' && (
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="font-medium text-[var(--bc-text)] hover:underline cursor-pointer"
              >
                Back to sign in
              </button>
            )}
          </div>
        </div>

        <footer className="pt-8 text-center text-xs text-[var(--bc-text-muted)]">
          {BETTERCHAT_BRAND.name} · {BETTERCHAT_BRAND.tagline} · {BETTERCHAT_BRAND.creatorCredit}
        </footer>
      </div>
    </div>
  );
}
