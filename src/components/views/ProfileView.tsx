import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, ShieldCheck, Upload } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { uploadProfileMedia } from '../../lib/firestoreService';
import { ALTARE_MEDIA_PREFIX, invalidatePresignCache } from '../../lib/storageApi';
import { fullNameSchema, usernameSchema, validateUploadFile } from '../../lib/validation';
import { DEFAULT_BANNER_IMAGE, type PresenceState } from '../../types';
import { Avatar } from '../common/Avatar';
import { BannerImage } from '../common/BannerImage';

export function ProfileView() {
  const { user, profile, updateUserProfile, deviceKeys } = useAuth();

  const [fullName, setFullName] = useState(profile?.fullName || '');
  const [username, setUsername] = useState(profile?.username || '');
  const [about, setAbout] = useState(profile?.about || '');
  const [customStatus, setCustomStatus] = useState(profile?.customStatus || '');
  const [visibility, setVisibility] = useState<PresenceState>(profile?.statusVisibility || 'online');
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [bannerUploadPct, setBannerUploadPct] = useState<number>(0);
  const [bannerPreviewUrl, setBannerPreviewUrl] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const avatarInput = useRef<HTMLInputElement | null>(null);
  const bannerInput = useRef<HTMLInputElement | null>(null);
  const bannerPreviewRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (bannerPreviewRef.current) {
        URL.revokeObjectURL(bannerPreviewRef.current);
        bannerPreviewRef.current = null;
      }
    };
  }, []);

  if (!profile || !user) return null;

  const clearBannerPreview = () => {
    if (bannerPreviewRef.current) {
      URL.revokeObjectURL(bannerPreviewRef.current);
      bannerPreviewRef.current = null;
    }
    setBannerPreviewUrl(null);
  };

  const handleImageUpload = async (file: File, kind: 'avatar' | 'banner') => {
    const validationErr = validateUploadFile(file, { scope: 'profile', imagesOnly: true });
    if (validationErr) {
      setFeedback({ type: 'err', text: validationErr });
      return;
    }

    if (kind === 'avatar') {
      setUploadingAvatar(true);
    } else {
      setUploadingBanner(true);
      setBannerUploadPct(0);
      clearBannerPreview();
      const preview = URL.createObjectURL(file);
      bannerPreviewRef.current = preview;
      setBannerPreviewUrl(preview);
    }
    setFeedback(null);

    try {
      const pointer = await uploadProfileMedia(user.uid, file, kind, (pct) => {
        if (kind === 'banner') setBannerUploadPct(pct);
      });
      if (pointer.startsWith(ALTARE_MEDIA_PREFIX)) {
        invalidatePresignCache(pointer.slice(ALTARE_MEDIA_PREFIX.length));
      }
      await updateUserProfile(kind === 'avatar' ? { avatarUrl: pointer } : { bannerUrl: pointer });
      if (kind === 'banner') {
        clearBannerPreview();
      }
      setFeedback({ type: 'ok', text: `${kind === 'avatar' ? 'Profile picture' : 'Banner'} updated.` });
    } catch (e) {
      if (kind === 'banner') {
        clearBannerPreview();
      }
      setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Upload failed.' });
    } finally {
      setUploadingAvatar(false);
      setUploadingBanner(false);
      setBannerUploadPct(0);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const nRes = fullNameSchema.safeParse(fullName);
    if (!nRes.success) return setFeedback({ type: 'err', text: nRes.error.issues[0].message });
    const uRes = usernameSchema.safeParse(username);
    if (!uRes.success) return setFeedback({ type: 'err', text: uRes.error.issues[0].message });

    setSaving(true);
    try {
      await updateUserProfile({
        fullName: nRes.data,
        username: uRes.data,
        about: about.trim().slice(0, 400),
        customStatus: customStatus.trim().slice(0, 80),
        statusVisibility: visibility,
      });
      setFeedback({ type: 'ok', text: 'Profile saved.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl mx-auto p-6 sm:p-8 space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">Profile</h1>
          <p className="text-sm text-[var(--bc-text-secondary)]">
            Customize your public identity across BetterChat.
          </p>
        </div>

        {/* Live preview card */}
        <div className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] overflow-hidden">
          <div className="relative h-40">
            <BannerImage
              src={profile.bannerUrl}
              fallbackSrc={DEFAULT_BANNER_IMAGE}
              previewUrl={bannerPreviewUrl}
              alt="Profile banner"
              className="w-full h-full object-cover"
            />
            {uploadingBanner && (
              <div className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
                <div
                  className="h-full bg-white transition-all duration-150"
                  style={{ width: `${Math.max(5, bannerUploadPct)}%` }}
                />
              </div>
            )}
            <input
              ref={bannerInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImageUpload(f, 'banner');
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => bannerInput.current?.click()}
              disabled={uploadingBanner}
              className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#08080A]/75 text-white text-xs backdrop-blur-sm hover:bg-[#08080A] cursor-pointer disabled:opacity-70"
            >
              {uploadingBanner ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              <span>{uploadingBanner ? `Uploading ${bannerUploadPct}%` : 'Change banner'}</span>
            </button>
          </div>

          <div className="px-6 pb-6 -mt-10 relative flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="flex items-end gap-4">
              <div className="relative">
                <Avatar
                  name={profile.fullName}
                  src={profile.avatarUrl}
                  size="xl"
                  presence={visibility}
                  className="ring-4 ring-[var(--bc-surface)] rounded-full"
                />
                <input
                  ref={avatarInput}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImageUpload(f, 'avatar');
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => avatarInput.current?.click()}
                  disabled={uploadingAvatar}
                  aria-label="Upload profile picture"
                  className="absolute bottom-0 right-0 p-1.5 rounded-full bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] ring-2 ring-[var(--bc-surface)] cursor-pointer"
                >
                  {uploadingAvatar ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                </button>
              </div>
              <div className="pb-1">
                <p className="font-display text-xl font-semibold">{fullName || profile.fullName}</p>
                <p className="text-xs font-mono text-[var(--bc-text-muted)]">@{username || profile.username}</p>
              </div>
            </div>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-4 py-3 rounded-xl border text-xs ${
              feedback.type === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <form onSubmit={handleSave} className="rounded-2xl border border-[var(--bc-border)] bg-[var(--bc-surface)] p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--bc-text-secondary)]">Display name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                maxLength={80}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--bc-text-secondary)]">Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))}
                maxLength={24}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm font-mono focus:outline-none focus:border-[var(--bc-accent)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--bc-text-secondary)]">Custom status</label>
              <input
                type="text"
                value={customStatus}
                onChange={(e) => setCustomStatus(e.target.value)}
                placeholder="Building something new…"
                maxLength={80}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--bc-text-secondary)]">Online visibility</label>
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as PresenceState)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm"
              >
                <option value="online">Online</option>
                <option value="idle">Idle</option>
                <option value="dnd">Do Not Disturb</option>
                <option value="invisible">Invisible</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--bc-text-secondary)]">About me</label>
            <textarea
              value={about}
              onChange={(e) => setAbout(e.target.value)}
              rows={3}
              maxLength={400}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--bc-border)] bg-[var(--bc-canvas)] text-sm focus:outline-none focus:border-[var(--bc-accent)] resize-none"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="flex items-center gap-1.5 text-xs text-[var(--bc-text-muted)] font-mono truncate">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span className="truncate">{deviceKeys?.fingerprint || 'Key pending'}</span>
            </span>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              <span>Save Profile</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
