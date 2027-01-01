// Web Audio API synthesizer for BetterChat acoustic feedback.
// Zero external audio assets needed; strictly respects user preferences.

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function playStartupSound(enabled: boolean): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(0.14, now + 0.14);
  master.gain.exponentialRampToValueAtTime(0.0001, now + 1.85);
  master.connect(ctx.destination);

  // Subtle architectural fifth chord (D3, A3, F#4, D5)
  const freqs = [146.83, 220.0, 329.63, 440.0];
  freqs.forEach((f, idx) => {
    const osc = ctx.createOscillator();
    osc.type = idx === 0 ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(f, now + idx * 0.05);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now + idx * 0.05);
    g.gain.exponentialRampToValueAtTime(idx === 0 ? 0.4 : 0.18 / (idx + 0.6), now + idx * 0.05 + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.75);

    osc.connect(g);
    g.connect(master);
    osc.start(now + idx * 0.05);
    osc.stop(now + 1.9);
  });
}

export function playWelcomeChime(enabled: boolean): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + idx * 0.085);
    gain.gain.setValueAtTime(0.0001, now + idx * 0.085);
    gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.085 + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.085 + 0.65);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + idx * 0.085);
    osc.stop(now + idx * 0.085 + 0.7);
  });
}

export function playNotificationTone(enabled: boolean): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(587.33, now);
  osc.frequency.exponentialRampToValueAtTime(880, now + 0.09);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.06, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.26);
}

export function playCallRingtone(enabled: boolean): () => void {
  if (!enabled) return () => {};
  let active = true;
  let timer: number | null = null;

  const ringOnce = () => {
    if (!active) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [440, 554.37].forEach((freq) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.05, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.6);
    });
    timer = window.setTimeout(ringOnce, 2200);
  };

  ringOnce();
  return () => {
    active = false;
    if (timer !== null) window.clearTimeout(timer);
  };
}
