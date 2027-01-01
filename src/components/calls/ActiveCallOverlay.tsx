import { useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';
import { playCallRingtone } from '../../lib/audio';
import { db } from '../../lib/firebase';
import type { CallSession, UserProfile } from '../../types';
import { Avatar } from '../common/Avatar';

interface ActiveCallOverlayProps {
  call: CallSession;
  currentUid: string;
  peerProfile?: UserProfile;
  soundEnabled: boolean;
  onClose: () => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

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
  onClose,
}: ActiveCallOverlayProps) {
  const isCaller = call.callerId === currentUid;
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const addedCandidatesRef = useRef<Set<string>>(new Set());

  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(call.mode !== 'video');
  const [sharingScreen, setSharingScreen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<string>(
    call.status === 'ringing' ? (isCaller ? 'Calling…' : 'Incoming call') : 'Connecting…',
  );

  // Incoming ringtone while ringing
  useEffect(() => {
    if (call.status !== 'ringing') return;
    if (isCaller) return;
    return playCallRingtone(soundEnabled);
  }, [call.status, isCaller, soundEnabled]);

  // Call duration timer once active
  useEffect(() => {
    if (call.status !== 'active') return;
    const timer = window.setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => window.clearInterval(timer);
  }, [call.status]);

  // Clean up tracks & RTCPeerConnection on unmount or terminal status
  useEffect(() => {
    if (['ended', 'declined', 'missed'].includes(call.status)) {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      pcRef.current?.close();
      const timeout = window.setTimeout(onClose, 900);
      return () => window.clearTimeout(timeout);
    }
  }, [call.status, onClose]);

  useEffect(() => {
    return () => {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      pcRef.current?.close();
    };
  }, []);

  const createPeerConnection = () => {
    if (pcRef.current) return pcRef.current;
    const pc = new RTCPeerConnection(RTC_CONFIG);

    pc.onicecandidate = (evt) => {
      if (evt.candidate) {
        void addDoc(collection(db, 'calls', call.id, 'candidates'), {
          senderId: currentUid,
          candidate: JSON.stringify(evt.candidate.toJSON()),
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
    };

    pc.ontrack = (evt) => {
      if (remoteVideoRef.current && evt.streams[0]) {
        remoteVideoRef.current.srcObject = evt.streams[0];
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') setConnectionState('Connected');
      else if (pc.connectionState === 'disconnected') setConnectionState('Reconnecting…');
      else if (pc.connectionState === 'failed') setConnectionState('Connection lost');
    };

    pcRef.current = pc;
    return pc;
  };

  const acquireLocalMedia = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: call.mode === 'video',
      });
      localStreamRef.current = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      return stream;
    } catch (err) {
      setMediaError(
        err instanceof Error
          ? `Media access unavailable: ${err.message}`
          : 'Could not access microphone or camera.',
      );
      return null;
    }
  };

  // Caller initializes offer once
  useEffect(() => {
    if (!isCaller || call.offer || call.status !== 'ringing') return;
    let cancelled = false;

    const startOffer = async () => {
      const pc = createPeerConnection();
      const stream = await acquireLocalMedia();
      if (cancelled) return;
      stream?.getTracks().forEach((t) => pc.addTrack(t, stream));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await updateDoc(doc(db, 'calls', call.id), {
        offer: JSON.stringify(offer),
        updatedAt: serverTimestamp(),
      });
    };

    void startOffer();
    return () => {
      cancelled = true;
    };
  }, [isCaller, call.id, call.offer, call.status]);

  // Apply remote answer when caller receives it
  useEffect(() => {
    if (!isCaller || !call.answer || !pcRef.current) return;
    const pc = pcRef.current;
    if (pc.currentRemoteDescription) return;
    try {
      const answer = JSON.parse(call.answer) as RTCSessionDescriptionInit;
      void pc.setRemoteDescription(new RTCSessionDescription(answer));
    } catch {
      // ignore invalid SDP
    }
  }, [isCaller, call.answer]);

  // Listen to ICE candidates from remote participant
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'calls', call.id, 'candidates'),
      (snap) => {
        const pc = pcRef.current;
        if (!pc) return;
        snap.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const data = change.doc.data();
          if (data.senderId === currentUid) return;
          if (addedCandidatesRef.current.has(change.doc.id)) return;
          addedCandidatesRef.current.add(change.doc.id);
          try {
            const cand = JSON.parse(data.candidate as string) as RTCIceCandidateInit;
            if (pc.remoteDescription) {
              void pc.addIceCandidate(new RTCIceCandidate(cand));
            }
          } catch {
            // ignore invalid candidate
          }
        });
      },
      (err) => {
        if (err.code === 'permission-denied') return;
        console.error('ICE candidate listener error:', err.message);
      },
    );
    return unsub;
  }, [call.id, currentUid]);

  const handleAccept = async () => {
    const pc = createPeerConnection();
    const stream = await acquireLocalMedia();
    stream?.getTracks().forEach((t) => pc.addTrack(t, stream));
    if (call.offer) {
      const offer = JSON.parse(call.offer) as RTCSessionDescriptionInit;
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await updateDoc(doc(db, 'calls', call.id), {
        answer: JSON.stringify(answer),
        status: 'active',
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'calls', call.id), {
        status: 'active',
        updatedAt: serverTimestamp(),
      });
    }
  };

  const handleEnd = async (status: 'ended' | 'declined') => {
    try {
      await updateDoc(doc(db, 'calls', call.id), {
        status,
        updatedAt: serverTimestamp(),
      });
    } catch {
      onClose();
    }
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
      setSharingScreen(false);
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = displayStream.getVideoTracks()[0];
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(screenTrack);
      } else {
        pcRef.current.addTrack(screenTrack, displayStream);
      }
      setSharingScreen(true);
      screenTrack.onended = () => setSharingScreen(false);
    } catch {
      // user cancelled share
    }
  };

  const peerName = peerProfile?.fullName || 'BetterChat User';

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#08080A]/95 backdrop-blur-md text-white p-6">
      <div className="w-full max-w-3xl rounded-2xl border border-zinc-800 bg-[#101013] overflow-hidden flex flex-col">
        {/* Video / Voice stage */}
        <div className="relative aspect-video bg-[#08080A] flex items-center justify-center overflow-hidden">
          {call.mode === 'video' && (
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 pointer-events-none">
            <Avatar name={peerName} src={peerProfile?.avatarUrl} size="xl" />
            <div className="text-center space-y-1">
              <h2 className="font-display text-2xl font-semibold">{peerName}</h2>
              <p className="text-xs text-zinc-400 font-mono tabular-nums">
                {call.status === 'active'
                  ? `${connectionState} · ${formatDuration(elapsed)}`
                  : call.status === 'ended'
                    ? 'Call ended'
                    : call.status === 'declined'
                      ? 'Call declined'
                      : connectionState}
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

        {mediaError && (
          <p className="px-6 py-2.5 text-xs text-amber-400 border-t border-zinc-800">
            {mediaError}
          </p>
        )}

        {/* Controls */}
        <div className="px-6 py-5 border-t border-zinc-800 flex items-center justify-center gap-3">
          {!isCaller && call.status === 'ringing' ? (
            <>
              <button
                type="button"
                onClick={() => void handleAccept()}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium cursor-pointer transition-colors"
              >
                <Phone className="w-4 h-4" />
                <span>Accept</span>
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
