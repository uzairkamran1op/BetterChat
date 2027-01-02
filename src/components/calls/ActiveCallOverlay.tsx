import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import { playCallRingtone } from '../../lib/audio';
import {
  applyAudioEnhancementLive,
  buildAudioConstraints,
  detectAudioEnhancementCapabilities,
} from '../../lib/audioEnhancement';
import { db } from '../../lib/firebase';
import {
  deriveCallPhaseLabel,
  fetchIceConfiguration,
  formatCallError,
  IceCandidateQueue,
  type CallConnectionPhase,
} from '../../lib/webrtc';
import type { CallSession, UserProfile } from '../../types';
import { Avatar } from '../common/Avatar';

interface ActiveCallOverlayProps {
  call: CallSession;
  currentUid: string;
  peerProfile?: UserProfile;
  soundEnabled: boolean;
  enhancedVoiceQuality?: boolean;
  onClose: () => void;
}

const RING_TIMEOUT_MS = 45_000;

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ActiveCallOverlay({
  call,
  currentUid,
  peerProfile,
  soundEnabled,
  enhancedVoiceQuality = false,
  onClose,
}: ActiveCallOverlayProps) {
  const isCaller = call.callerId === currentUid;

  // Dedicated persistent audio element for ALL calls (audio AND video)
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const candidateQueueRef = useRef<IceCandidateQueue>(new IceCandidateQueue());
  const acceptedRef = useRef(false);
  const creatingAnswerRef = useRef(false);
  const creatingOfferRef = useRef(false);
  const endedRef = useRef(false);
  const turnConfiguredRef = useRef(false);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const enhancedVoiceQualityRef = useRef(enhancedVoiceQuality);
  const appliedEnhancedRef = useRef<boolean | null>(null);

  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(call.mode !== 'video');
  const [sharingScreen, setSharingScreen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [hasRemoteAudio, setHasRemoteAudio] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [phase, setPhase] = useState<CallConnectionPhase>(
    call.status === 'ringing' ? (isCaller ? 'calling' : 'incoming') : 'connecting',
  );
  const audioEnhancementSupported = detectAudioEnhancementCapabilities().anySupported;

  useEffect(() => {
    enhancedVoiceQualityRef.current = enhancedVoiceQuality;
  }, [enhancedVoiceQuality]);

  const cleanupMediaAndPeer = useCallback(() => {
    try {
      screenTrackRef.current?.stop();
    } catch {
      // ignore
    }
    screenTrackRef.current = null;

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      localStreamRef.current = null;
    }

    if (remoteAudioRef.current) {
      try {
        remoteAudioRef.current.pause();
        remoteAudioRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }

    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // ignore
      }
      pcRef.current = null;
    }

    remoteStreamRef.current = null;
    appliedEnhancedRef.current = null;
    candidateQueueRef.current.clear();
  }, []);

  const attemptPlayRemoteAudio = useCallback(async () => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl || !remoteStreamRef.current) return;
    if (audioEl.srcObject !== remoteStreamRef.current) {
      audioEl.srcObject = remoteStreamRef.current;
    }
    audioEl.muted = false;
    audioEl.volume = 1;
    try {
      await audioEl.play();
      setAutoplayBlocked(false);
    } catch {
      setAutoplayBlocked(true);
    }
  }, []);

  const flushRemoteCandidates = useCallback(async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription) return;
    await candidateQueueRef.current.flushInto(async (candidate) => {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    });
  }, []);

  const createPeerConnection = useCallback(async () => {
    if (pcRef.current) return pcRef.current;
    const iceConfig = await fetchIceConfiguration();
    turnConfiguredRef.current = iceConfig.turnConfigured;

    const pc = new RTCPeerConnection(iceConfig.configuration);

    pc.onicecandidate = (evt) => {
      if (evt.candidate && !endedRef.current) {
        void addDoc(collection(db, 'calls', call.id, 'candidates'), {
          senderId: currentUid,
          candidate: JSON.stringify(evt.candidate.toJSON()),
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
    };

    pc.ontrack = (evt) => {
      // Ensure we handle both stream-backed tracks and streamless track events
      if (!remoteStreamRef.current) {
        remoteStreamRef.current = evt.streams?.[0] ? evt.streams[0] : new MediaStream();
      }
      const stream = remoteStreamRef.current;
      if (!stream.getTracks().some((t) => t.id === evt.track.id)) {
        stream.addTrack(evt.track);
      }

      if (evt.track.kind === 'audio') {
        setHasRemoteAudio(true);
        evt.track.onended = () => setHasRemoteAudio(false);
        evt.track.onunmute = () => {
          setHasRemoteAudio(true);
          void attemptPlayRemoteAudio();
        };
      }

      // Always attach remote audio to the persistent <audio> element (audio AND video calls)
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = stream;
        remoteAudioRef.current.muted = false;
        remoteAudioRef.current.volume = 1;
        void attemptPlayRemoteAudio();
      }

      if (remoteVideoRef.current && evt.track.kind === 'video') {
        remoteVideoRef.current.srcObject = stream;
        void remoteVideoRef.current.play().catch(() => {});
      }
    };

    const syncConnectionPhase = () => {
      const connState = pc.connectionState;
      const iceState = pc.iceConnectionState;

      if (connState === 'connected' || iceState === 'connected' || iceState === 'completed') {
        setPhase('connected');
      } else if (connState === 'disconnected' || iceState === 'disconnected') {
        setPhase('reconnecting');
      } else if (connState === 'failed' || iceState === 'failed') {
        setPhase('failed');
        setMediaError((prev) =>
          prev ||
          (turnConfiguredRef.current
            ? 'Voice connection failed. Check your network and try again.'
            : 'Direct peer-to-peer connection failed across networks. Configure a TURN server on the backend for reliable calls across strict firewalls/NATs.'),
        );
      } else if (connState === 'connecting' || iceState === 'checking') {
        setPhase('connecting');
      }
    };

    pc.onconnectionstatechange = syncConnectionPhase;
    pc.oniceconnectionstatechange = syncConnectionPhase;

    pcRef.current = pc;
    return pc;
  }, [call.id, currentUid, attemptPlayRemoteAudio]);

  const acquireLocalMedia = useCallback(async () => {
    if (localStreamRef.current) return localStreamRef.current;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMediaError('Microphone access is not supported in this environment.');
      return null;
    }
    try {
      const requestedEnhanced = Boolean(enhancedVoiceQualityRef.current);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: buildAudioConstraints(requestedEnhanced),
        video: call.mode === 'video' ? { facingMode: 'user' } : false,
      });
      localStreamRef.current = stream;
      appliedEnhancedRef.current = requestedEnhanced;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }
      return stream;
    } catch (err) {
      setMediaError(formatCallError(err));
      return null;
    }
  }, [call.mode]);

  // Apply live changes to Enhanced Voice Quality without disconnecting the active call
  useEffect(() => {
    const stream = localStreamRef.current;
    if (!stream || endedRef.current) return;
    const nextEnabled = Boolean(enhancedVoiceQuality);
    if (appliedEnhancedRef.current === null || appliedEnhancedRef.current === nextEnabled) {
      return;
    }

    let cancelled = false;
    void applyAudioEnhancementLive({
      pc: pcRef.current,
      stream,
      enabled: nextEnabled,
    }).then((result) => {
      if (cancelled || endedRef.current) return;
      if (result.ok) {
        appliedEnhancedRef.current = nextEnabled;
        setAudioNotice(result.warning || null);
      } else {
        setAudioNotice(
          result.warning ||
            'Unable to update microphone enhancement live. Previous microphone settings remain active.',
        );
      }
    });

    return () => {
      cancelled = true;
    };
  }, [enhancedVoiceQuality]);

  const attachLocalTracks = useCallback((pc: RTCPeerConnection, stream: MediaStream | null) => {
    const existingKinds = new Set(
      pc.getSenders().map((s) => s.track?.kind).filter(Boolean),
    );
    if (stream) {
      stream.getTracks().forEach((track) => {
        if (!existingKinds.has(track.kind)) {
          pc.addTrack(track, stream);
        }
      });
    }
    // If mic was denied or missing, still negotiate recvonly audio so SDP completes cleanly
    const hasAudioTransceiver = pc
      .getTransceivers()
      .some((t) => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio');
    if (!hasAudioTransceiver) {
      try {
        pc.addTransceiver('audio', { direction: 'recvonly' });
      } catch {
        // ignore unsupported
      }
    }
  }, []);

  const handleEnd = useCallback(
    async (status: 'ended' | 'declined' | 'missed') => {
      if (endedRef.current) return;
      endedRef.current = true;
      setPhase(status);
      cleanupMediaAndPeer();
      try {
        await updateDoc(doc(db, 'calls', call.id), {
          status,
          updatedAt: serverTimestamp(),
        });
      } catch {
        onClose();
      }
    },
    [call.id, cleanupMediaAndPeer, onClose],
  );

  // Incoming ringtone while ringing
  useEffect(() => {
    if (call.status !== 'ringing' || isCaller || acceptedRef.current) return;
    return playCallRingtone(soundEnabled);
  }, [call.status, isCaller, soundEnabled, accepting]);

  // Auto-timeout unanswered ringing calls (prevents stuck calls forever)
  useEffect(() => {
    if (call.status !== 'ringing' || !isCaller) return;
    const timeout = window.setTimeout(() => {
      if (!endedRef.current) {
        void handleEnd('missed');
      }
    }, RING_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [call.status, isCaller, handleEnd]);

  // Call duration timer ONLY once actually connected
  useEffect(() => {
    if (phase !== 'connected') return;
    const timer = window.setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  // React to terminal call status updates from remote side
  useEffect(() => {
    if (['ended', 'declined', 'missed'].includes(call.status)) {
      endedRef.current = true;
      setPhase(call.status as CallConnectionPhase);
      cleanupMediaAndPeer();
      const timeout = window.setTimeout(onClose, 900);
      return () => window.clearTimeout(timeout);
    }
  }, [call.status, cleanupMediaAndPeer, onClose]);

  // Ensure tracks & peer connection clean up on unmount or browser close
  useEffect(() => {
    const onUnload = () => {
      if (!endedRef.current) {
        endedRef.current = true;
        void updateDoc(doc(db, 'calls', call.id), {
          status: 'ended',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      cleanupMediaAndPeer();
    };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onUnload);
      cleanupMediaAndPeer();
    };
  }, [call.id, cleanupMediaAndPeer]);

  // Caller initializes offer once
  useEffect(() => {
    if (!isCaller || call.offer || call.status !== 'ringing' || creatingOfferRef.current) return;
    creatingOfferRef.current = true;
    let cancelled = false;

    const startOffer = async () => {
      try {
        const pc = await createPeerConnection();
        const stream = await acquireLocalMedia();
        if (cancelled || endedRef.current) return;
        attachLocalTracks(pc, stream);

        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: call.mode === 'video',
        });
        await pc.setLocalDescription(offer);
        await updateDoc(doc(db, 'calls', call.id), {
          offer: JSON.stringify(pc.localDescription),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        setMediaError(formatCallError(err));
        setPhase('failed');
      } finally {
        creatingOfferRef.current = false;
      }
    };

    void startOffer();
    return () => {
      cancelled = true;
    };
  }, [
    isCaller,
    call.id,
    call.mode,
    call.offer,
    call.status,
    createPeerConnection,
    acquireLocalMedia,
    attachLocalTracks,
  ]);

  // Apply remote answer when caller receives it, then flush queued ICE candidates
  useEffect(() => {
    if (!isCaller || !call.answer) return;
    const pc = pcRef.current;
    if (!pc || pc.currentRemoteDescription) return;
    let cancelled = false;

    const applyAnswer = async () => {
      try {
        setPhase('connecting');
        const answer = JSON.parse(call.answer!) as RTCSessionDescriptionInit;
        await pc.setRemoteDescription(new RTCSessionDescription(answer));
        if (!cancelled) {
          await flushRemoteCandidates(pc);
        }
      } catch (err) {
        console.error('Failed to apply remote WebRTC answer:', err);
      }
    };

    void applyAnswer();
    return () => {
      cancelled = true;
    };
  }, [isCaller, call.answer, flushRemoteCandidates]);

  // Callee: complete SDP answer negotiation whenever BOTH user accepted AND call.offer exists
  const completeCalleeAnswer = useCallback(async () => {
    if (isCaller || !acceptedRef.current || !call.offer || creatingAnswerRef.current) return;
    creatingAnswerRef.current = true;
    try {
      setPhase('connecting');
      const pc = await createPeerConnection();
      if (pc.currentRemoteDescription) return;
      const stream = await acquireLocalMedia();
      if (endedRef.current) return;
      attachLocalTracks(pc, stream);

      const offer = JSON.parse(call.offer) as RTCSessionDescriptionInit;
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      await flushRemoteCandidates(pc);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await updateDoc(doc(db, 'calls', call.id), {
        answer: JSON.stringify(pc.localDescription),
        status: 'active',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setMediaError(formatCallError(err));
      setPhase('failed');
    } finally {
      creatingAnswerRef.current = false;
    }
  }, [
    isCaller,
    call.id,
    call.offer,
    createPeerConnection,
    acquireLocalMedia,
    attachLocalTracks,
    flushRemoteCandidates,
  ]);

  // Trigger callee answer if offer arrived AFTER user clicked Accept
  useEffect(() => {
    if (!isCaller && acceptedRef.current && call.offer && !call.answer) {
      void completeCalleeAnswer();
    }
  }, [isCaller, call.offer, call.answer, completeCalleeAnswer]);

  // Listen to ICE candidates from remote participant — queue before remoteDescription is ready!
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'calls', call.id, 'candidates'),
      (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const data = change.doc.data();
          if (data.senderId === currentUid) return;
          if (candidateQueueRef.current.hasSeen(change.doc.id)) return;

          try {
            const cand = JSON.parse(data.candidate as string) as RTCIceCandidateInit;
            const pc = pcRef.current;
            if (pc && pc.remoteDescription) {
              // Mark seen and add immediately
              candidateQueueRef.current.enqueue(change.doc.id, cand);
              void flushRemoteCandidates(pc);
            } else {
              // Buffer safely until pc & remoteDescription exist
              candidateQueueRef.current.enqueue(change.doc.id, cand);
            }
          } catch {
            // ignore malformed candidate
          }
        });
      },
      (err) => {
        if (err.code === 'permission-denied') return;
        console.error('ICE candidate listener error:', err.message);
      },
    );
    return unsub;
  }, [call.id, currentUid, flushRemoteCandidates]);

  const handleAccept = async () => {
    if (acceptedRef.current) return;
    acceptedRef.current = true;
    setAccepting(true);
    setPhase('connecting');

    // Unlock audio element directly inside the user gesture
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = false;
      remoteAudioRef.current.volume = 1;
    }

    if (call.offer) {
      await completeCalleeAnswer();
    } else {
      // Offer hasn't arrived from Firestore yet; mark active and let effect finish SDP exchange
      await updateDoc(doc(db, 'calls', call.id), {
        status: 'active',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    setAccepting(false);
  };

  const toggleMute = () => {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    setMuted(next);
  };

  const toggleCamera = () => {
    const next = !cameraOff;
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
    setCameraOff(next);
  };

  const toggleScreenShare = async () => {
    if (!pcRef.current) return;
    if (sharingScreen) {
      screenTrackRef.current?.stop();
      screenTrackRef.current = null;
      const camTrack = localStreamRef.current?.getVideoTracks()[0] || null;
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) await sender.replaceTrack(camTrack);
      setSharingScreen(false);
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = displayStream.getVideoTracks()[0];
      screenTrackRef.current = screenTrack;
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(screenTrack);
      } else {
        pcRef.current.addTrack(screenTrack, displayStream);
      }
      setSharingScreen(true);
      screenTrack.onended = () => {
        screenTrackRef.current = null;
        setSharingScreen(false);
      };
    } catch {
      // user cancelled share
    }
  };

  const peerName = peerProfile?.fullName || 'BetterChat User';
  const statusText =
    phase === 'connected'
      ? `${deriveCallPhaseLabel(phase)} · ${formatDuration(elapsed)}`
      : deriveCallPhaseLabel(phase);

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#08080A]/95 backdrop-blur-md text-white p-6">
      {/* Persistent remote audio output for BOTH voice calls and video calls */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      <div className="w-full max-w-3xl rounded-2xl border border-zinc-800 bg-[#101013] overflow-hidden flex flex-col">
        {/* Video / Voice stage */}
        <div className="relative aspect-video bg-[#08080A] flex items-center justify-center overflow-hidden">
          {call.mode === 'video' && (
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 pointer-events-none">
            <Avatar name={peerName} src={peerProfile?.avatarUrl} size="xl" />
            <div className="text-center space-y-1">
              <h2 className="font-display text-2xl font-semibold">{peerName}</h2>
              <p className="text-xs text-zinc-400 font-mono tabular-nums">
                {statusText}
              </p>
              <p className="text-[11px] text-zinc-500">
                WebRTC DTLS-SRTP transport encryption
                {phase === 'connected' && hasRemoteAudio ? ' · Audio active' : ''}
                {phase === 'connected' && enhancedVoiceQuality && audioEnhancementSupported
                  ? ' · Enhanced voice'
                  : ''}
              </p>
            </div>
          </div>

          {call.mode === 'video' && (
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className="absolute bottom-4 right-4 w-36 aspect-video rounded-xl border border-zinc-700 object-cover bg-zinc-900"
            />
          )}
        </div>

        {autoplayBlocked && (
          <div className="px-6 py-2.5 border-t border-zinc-800 bg-zinc-900/90 flex items-center justify-between gap-3 text-xs">
            <span className="text-zinc-300">
              Browser blocked automatic audio playback. Click to hear {peerName}.
            </span>
            <button
              type="button"
              onClick={() => void attemptPlayRemoteAudio()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-black font-medium cursor-pointer shrink-0"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Enable Audio</span>
            </button>
          </div>
        )}

        {mediaError && (
          <p className="px-6 py-2.5 text-xs text-amber-400 border-t border-zinc-800">
            {mediaError}
          </p>
        )}

        {audioNotice && !mediaError && (
          <p className="px-6 py-2.5 text-xs text-zinc-300 border-t border-zinc-800">
            {audioNotice}
          </p>
        )}

        {/* Controls */}
        <div className="px-6 py-5 border-t border-zinc-800 flex items-center justify-center gap-3">
          {!isCaller && call.status === 'ringing' && !acceptedRef.current ? (
            <>
              <button
                type="button"
                disabled={accepting}
                onClick={() => void handleAccept()}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium cursor-pointer transition-colors disabled:opacity-60"
              >
                <Phone className="w-4 h-4" />
                <span>{accepting ? 'Joining…' : 'Accept'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleEnd('declined')}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium cursor-pointer transition-colors"
              >
                <PhoneOff className="w-4 h-4" />
                <span>Decline</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                className={`p-3.5 rounded-xl border transition-colors cursor-pointer ${
                  muted
                    ? 'border-rose-500/40 bg-rose-500/20 text-rose-300'
                    : 'border-zinc-700 bg-zinc-900 text-white hover:bg-zinc-800'
                }`}
              >
                {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>
              {call.mode === 'video' && (
                <button
                  type="button"
                  onClick={toggleCamera}
                  aria-label={cameraOff ? 'Turn camera on' : 'Turn camera off'}
                  className={`p-3.5 rounded-xl border transition-colors cursor-pointer ${
                    cameraOff
                      ? 'border-rose-500/40 bg-rose-500/20 text-rose-300'
                      : 'border-zinc-700 bg-zinc-900 text-white hover:bg-zinc-800'
                  }`}
                >
                  {cameraOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleScreenShare()}
                aria-label="Share screen"
                title="Share screen"
                className={`p-3.5 rounded-xl border transition-colors cursor-pointer ${
                  sharingScreen
                    ? 'border-white bg-white text-black'
                    : 'border-zinc-700 bg-zinc-900 text-white hover:bg-zinc-800'
                }`}
              >
                <MonitorUp className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => void handleEnd('ended')}
                aria-label="End call"
                className="inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium cursor-pointer transition-colors"
              >
                <PhoneOff className="w-5 h-5" />
                <span>End call</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
