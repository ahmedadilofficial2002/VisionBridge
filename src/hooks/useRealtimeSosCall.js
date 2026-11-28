import { useCallback, useEffect, useRef, useState } from 'react';
import { mediaDevices, RTCPeerConnection, RTCSessionDescription } from 'react-native-webrtc';
import io from 'socket.io-client';

const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];

const buildSocketUrl = (apiBaseUrl) => {
  if (!apiBaseUrl) return null;
  return apiBaseUrl.replace(/\/+$/, '');
};

export default function useRealtimeSosCall({
  apiBaseUrl,
  sessionId,
  role,
  polite = false,
  onRemoteHangup,
}) {
  const [connected, setConnected] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);

  const socketRef = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const makingOfferRef = useRef(false);
  const ignoreOfferRef = useRef(false);
  const isClosedRef = useRef(false);

  const cleanupMedia = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
  }, []);

  const cleanup = useCallback(() => {
    isClosedRef.current = true;
    const socket = socketRef.current;
    if (socket) {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    }
    const pc = pcRef.current;
    if (pc) {
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onnegotiationneeded = null;
      pc.onconnectionstatechange = null;
      pc.close();
      pcRef.current = null;
    }
    setConnected(false);
    cleanupMedia();
  }, [cleanupMedia]);

  const configureSpeaker = useCallback(
    (enabled) => {
      setSpeakerOn(enabled);
      const stream = localStreamRef.current;
      if (!stream) return;
      stream.getAudioTracks().forEach((track) => {
        if (typeof track._setVolume === 'function') track._setVolume(enabled ? 1.0 : 0.9);
      });
    },
    [],
  );

  const setMicMuted = useCallback((value) => {
    setMuted(value);
    const stream = localStreamRef.current;
    if (!stream) return;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !value;
    });
  }, []);

  useEffect(() => {
    if (!sessionId || !apiBaseUrl || !role) return () => {};
    isClosedRef.current = false;

    let mounted = true;

    const setup = async () => {
      const stream = await mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      if (!mounted) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      localStreamRef.current = stream;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      pcRef.current = pc;
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      const socket = io(buildSocketUrl(apiBaseUrl), {
        transports: ['websocket'],
        forceNew: true,
        reconnection: true,
        timeout: 10000,
      });
      socketRef.current = socket;

      pc.onicecandidate = (evt) => {
        if (evt.candidate && socket.connected) {
          socket.emit('rtc:ice', { sessionId, role, candidate: evt.candidate });
        }
      };

      pc.onnegotiationneeded = async () => {
        try {
          makingOfferRef.current = true;
          await pc.setLocalDescription(await pc.createOffer({ offerToReceiveAudio: true }));
          if (socket.connected) {
            socket.emit('rtc:signal', { sessionId, role, description: pc.localDescription });
          }
        } catch {
          // ignore
        } finally {
          makingOfferRef.current = false;
        }
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        setConnected(state === 'connected');
        if (state === 'failed' || state === 'closed' || state === 'disconnected') {
          if (!isClosedRef.current) onRemoteHangup?.();
        }
      };

      pc.ontrack = (event) => {
        const [remoteStream] = event.streams;
        if (!remoteStream) return;
        remoteStream.getAudioTracks().forEach((t) => {
          t.enabled = true;
        });
      };

      socket.on('connect', () => {
        socket.emit('rtc:join', { sessionId, role });
      });

      socket.on('rtc:peer-ready', async () => {
        try {
          if (!pcRef.current || makingOfferRef.current) return;
          makingOfferRef.current = true;
          await pc.setLocalDescription(await pc.createOffer({ offerToReceiveAudio: true }));
          socket.emit('rtc:signal', { sessionId, role, description: pc.localDescription });
        } catch {
          // ignore
        } finally {
          makingOfferRef.current = false;
        }
      });

      socket.on('rtc:signal', async ({ description }) => {
        const p = pcRef.current;
        if (!p || !description) return;
        const readyForOffer =
          !makingOfferRef.current && (p.signalingState === 'stable' || p.signalingState === 'have-local-offer');
        const offerCollision = description.type === 'offer' && !readyForOffer;
        ignoreOfferRef.current = !polite && offerCollision;
        if (ignoreOfferRef.current) return;

        try {
          await p.setRemoteDescription(new RTCSessionDescription(description));
          if (description.type === 'offer') {
            await p.setLocalDescription(await p.createAnswer());
            socket.emit('rtc:signal', { sessionId, role, description: p.localDescription });
          }
        } catch {
          // ignore signaling race failures
        }
      });

      socket.on('rtc:ice', async ({ candidate }) => {
        const p = pcRef.current;
        if (!p || !candidate || ignoreOfferRef.current) return;
        try {
          await p.addIceCandidate(candidate);
        } catch {
          // ignore
        }
      });

      socket.on('rtc:hangup', () => {
        if (!isClosedRef.current) onRemoteHangup?.();
      });
    };

    setup().catch(() => {
      if (!isClosedRef.current) onRemoteHangup?.();
    });

    return () => {
      mounted = false;
      cleanup();
    };
  }, [apiBaseUrl, cleanup, onRemoteHangup, polite, role, sessionId]);

  const hangup = useCallback(() => {
    if (socketRef.current?.connected && sessionId) {
      socketRef.current.emit('rtc:hangup', { sessionId, role });
    }
    cleanup();
  }, [cleanup, role, sessionId]);

  return {
    connected,
    muted,
    speakerOn,
    setMicMuted,
    configureSpeaker,
    hangup,
  };
}

