export interface AudioEnhancementCapabilities {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  anySupported: boolean;
}

export interface LiveAudioUpdateResult {
  ok: boolean;
  method: 'none' | 'applyConstraints' | 'replaceTrack' | 'restored';
  appliedConstraints: MediaTrackConstraints | null;
  warning?: string;
}

/**
 * Inspects browser/Electron mediaDevices.getSupportedConstraints() safely.
 * Never throws in SSR, Node tests, or restricted environments.
 */
export function detectAudioEnhancementCapabilities(
  supported?: MediaTrackSupportedConstraints | null,
): AudioEnhancementCapabilities {
  const source =
    supported !== undefined
      ? supported
      : typeof navigator !== 'undefined' &&
          typeof navigator.mediaDevices?.getSupportedConstraints === 'function'
        ? navigator.mediaDevices.getSupportedConstraints()
        : null;

  const echoCancellation = Boolean(source?.echoCancellation);
  const noiseSuppression = Boolean(source?.noiseSuppression);
  const autoGainControl = Boolean(source?.autoGainControl);

  return {
    echoCancellation,
    noiseSuppression,
    autoGainControl,
    anySupported: echoCancellation || noiseSuppression || autoGainControl,
  };
}

/**
 * Builds getUserMedia / track audio constraints:
 * - When disabled (default): returns `true` to preserve standard microphone behavior
 *   without enabling extra processing automatically.
 * - When enabled: includes ONLY genuinely supported options among echoCancellation,
 *   noiseSuppression, and autoGainControl. If the runtime cannot report supported
 *   constraints, gracefully falls back to `true` rather than failing mic capture.
 */
export function buildAudioConstraints(
  enhancedEnabled: boolean,
  supported?: MediaTrackSupportedConstraints | null,
): boolean | MediaTrackConstraints {
  if (!enhancedEnabled) {
    return true;
  }

  const caps = detectAudioEnhancementCapabilities(supported);
  if (!caps.anySupported) {
    return true;
  }

  const constraints: MediaTrackConstraints = {};
  if (caps.echoCancellation) constraints.echoCancellation = true;
  if (caps.noiseSuppression) constraints.noiseSuppression = true;
  if (caps.autoGainControl) constraints.autoGainControl = true;
  return constraints;
}

function buildDisabledTrackConstraints(
  supported?: MediaTrackSupportedConstraints | null,
): MediaTrackConstraints | null {
  const caps = detectAudioEnhancementCapabilities(supported);
  if (!caps.anySupported) return null;
  const constraints: MediaTrackConstraints = {};
  if (caps.echoCancellation) constraints.echoCancellation = false;
  if (caps.noiseSuppression) constraints.noiseSuppression = false;
  if (caps.autoGainControl) constraints.autoGainControl = false;
  return constraints;
}

/**
 * Safely updates an active call's microphone track when "Enhanced Voice Quality"
 * is toggled live during a call.
 *
 * Strategy:
 * 1. Snapshot the previous track constraints and mute state (`enabled`).
 * 2. Attempt in-place `track.applyConstraints()` first (no disconnect, minimal latency).
 * 3. If unsupported or rejected, reacquire via `getUserMedia()` and swap with
 *    `sender.replaceTrack()` while preserving mute state and keeping the call alive.
 * 4. If reacquisition or replacement fails, restore the previous track and constraints.
 */
export async function applyAudioEnhancementLive(params: {
  pc: RTCPeerConnection | null;
  stream: MediaStream | null;
  enabled: boolean;
  supported?: MediaTrackSupportedConstraints | null;
  mediaDevices?: Pick<MediaDevices, 'getUserMedia'>;
}): Promise<LiveAudioUpdateResult> {
  const { pc, stream, enabled, supported } = params;
  const devices =
    params.mediaDevices ??
    (typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined);

  if (!stream) {
    return { ok: true, method: 'none', appliedConstraints: null };
  }

  const currentTrack = stream.getAudioTracks()[0];
  if (!currentTrack || currentTrack.readyState === 'ended') {
    return { ok: true, method: 'none', appliedConstraints: null };
  }

  const caps = detectAudioEnhancementCapabilities(supported);
  if (!caps.anySupported) {
    return {
      ok: true,
      method: 'none',
      appliedConstraints: null,
      warning: enabled
        ? 'Your browser or device does not report support for adjustable audio processing constraints. Standard microphone audio remains active.'
        : undefined,
    };
  }

  const previousConstraints =
    typeof currentTrack.getConstraints === 'function'
      ? { ...currentTrack.getConstraints() }
      : {};
  const previousEnabled = currentTrack.enabled;

  const targetConstraints = enabled
    ? (buildAudioConstraints(true, supported) as MediaTrackConstraints)
    : buildDisabledTrackConstraints(supported);

  if (!targetConstraints) {
    return { ok: true, method: 'none', appliedConstraints: null };
  }

  // Step 1: Try in-place constraint update (avoids disconnecting or glitching the call)
  if (typeof currentTrack.applyConstraints === 'function') {
    try {
      await currentTrack.applyConstraints(targetConstraints);
      return {
        ok: true,
        method: 'applyConstraints',
        appliedConstraints: targetConstraints,
      };
    } catch {
      // Fall through to safe track replacement
    }
  }

  // Step 2: Reacquire microphone track safely and replace via RTCRtpSender.replaceTrack
  if (!devices?.getUserMedia) {
    return {
      ok: false,
      method: 'restored',
      appliedConstraints: null,
      warning: 'Could not update microphone settings live. Previous microphone configuration kept active.',
    };
  }

  let replacementTrack: MediaStreamTrack | null = null;
  let replacementStream: MediaStream | null = null;
  try {
    replacementStream = await devices.getUserMedia({
      audio: enabled ? targetConstraints : true,
      video: false,
    });
    replacementTrack = replacementStream.getAudioTracks()[0] || null;
    if (!replacementTrack) {
      throw new Error('No audio track returned from microphone.');
    }

    // Preserve user mute state across track swap
    replacementTrack.enabled = previousEnabled;

    const audioSender = pc
      ? pc.getSenders().find((s) => s.track?.kind === 'audio' || s.track === currentTrack)
      : undefined;

    if (audioSender) {
      await audioSender.replaceTrack(replacementTrack);
    }

    stream.removeTrack(currentTrack);
    stream.addTrack(replacementTrack);
    try {
      currentTrack.stop();
    } catch {
      // ignore stop error on previous track
    }

    return {
      ok: true,
      method: 'replaceTrack',
      appliedConstraints: enabled ? targetConstraints : null,
    };
  } catch {
    // Clean up any partial replacement stream without disturbing the active call
    if (replacementStream) {
      replacementStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
    }

    // Attempt to restore previous constraints on the surviving original track
    if (typeof currentTrack.applyConstraints === 'function') {
      try {
        await currentTrack.applyConstraints(previousConstraints);
      } catch {
        // leave original track running as-is
      }
    }
    currentTrack.enabled = previousEnabled;

    return {
      ok: false,
      method: 'restored',
      appliedConstraints: null,
      warning: 'Unable to apply the updated microphone setting live. Previous microphone configuration was restored.',
    };
  }
}
