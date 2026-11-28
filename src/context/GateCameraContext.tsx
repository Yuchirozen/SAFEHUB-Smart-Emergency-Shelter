// src/context/GateCameraContext.tsx
// Global Laptop Webcam Manager & Automatic IR Gate Capture Engine for SAFEHUB.
// Requests camera permission when SAFEHUB opens, keeps the built-in webcam stream ready,
// listens to ESP32 IR entrance (GPIO 33) and exit (GPIO 27) events via Firebase RTDB,
// and automatically captures + uploads frames without manual clicks.

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../services/firebase';

export type WebcamState =
  | 'initializing'
  | 'ready'
  | 'capturing'
  | 'uploading'
  | 'permission_denied'
  | 'unavailable'
  | 'disconnected'
  | 'error';

export type GateDirection = 'ENTERED' | 'EXITED';

export interface GateRtdbEvent {
  eventId: string;
  deviceId: string;
  shelterId?: string;
  eventType?: GateDirection;
  pin?: number;
  occupancy?: number;
  timestamp: number;
  state?: string;
  sensor?: string;
  simulated?: boolean;
}

export interface GateCaptureResult {
  success: boolean;
  eventId: string;
  eventType: GateDirection;
  pin: number;
  shelterId: string;
  occupancy?: number;
  verified?: boolean;
  name?: string;
  status?: string;
  announcement?: string;
  telegramSent?: boolean;
  telegramError?: string;
  capturedAt: number;
  photoPreview?: string;
}

interface GateCameraContextValue {
  webcamState: WebcamState;
  streamActive: boolean;
  cameraError: string | null;
  cameraLabel: string | null;
  firebaseConnected: boolean;
  cooldownSec: number;
  lastCapturedPhoto: string | null;
  lastCaptureResult: GateCaptureResult | null;
  lastEventTime: number | null;
  activityVersion: number;
  stream: MediaStream | null;
  startCamera: () => Promise<void>;
  stopCamera: () => void;
  triggerSimulatedGateEvent: (eventType: GateDirection, badgeId?: string) => Promise<void>;
}

const GateCameraContext = createContext<GateCameraContextValue | null>(null);

const COOLDOWN_SECONDS = 4;
const STALE_EVENT_MS = 15000;

export const GateCameraProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const hiddenVideoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [stream, setStream] = useState<MediaStream | null>(null);
  const [webcamState, setWebcamState] = useState<WebcamState>('initializing');
  const [streamActive, setStreamActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraLabel, setCameraLabel] = useState<string | null>(null);
  const [firebaseConnected, setFirebaseConnected] = useState<boolean>(true);
  const [cooldownSec, setCooldownSec] = useState<number>(0);
  const [lastCapturedPhoto, setLastCapturedPhoto] = useState<string | null>(null);
  const [lastCaptureResult, setLastCaptureResult] = useState<GateCaptureResult | null>(null);
  const [lastEventTime, setLastEventTime] = useState<number | null>(null);
  const [activityVersion, setActivityVersion] = useState<number>(0);

  const processedEventIdsRef = useRef<Set<string>>(new Set());
  const lastDirectionTriggerRef = useRef<Record<string, number>>({});
  const cooldownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (hiddenVideoRef.current) {
      hiddenVideoRef.current.srcObject = null;
    }
    setStream(null);
    setStreamActive(false);
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    setWebcamState('initializing');

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setWebcamState('unavailable');
        setCameraError('Browser MediaDevices API is unavailable on this origin.');
        return;
      }

      // Stop any previous tracks before re-acquiring
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }

      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });

      streamRef.current = mediaStream;
      setStream(mediaStream);

      const videoTrack = mediaStream.getVideoTracks()[0];
      if (videoTrack) {
        setCameraLabel(videoTrack.label || 'Built-in Laptop Webcam');
        videoTrack.addEventListener('ended', () => {
          setStreamActive(false);
          setWebcamState('disconnected');
          setCameraError('Laptop webcam disconnected. Reconnect camera or click Retry.');
        });
      }

      if (hiddenVideoRef.current) {
        hiddenVideoRef.current.srcObject = mediaStream;
        await hiddenVideoRef.current.play().catch(() => {});
      }

      setStreamActive(true);
      setWebcamState('ready');
    } catch (err: any) {
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setWebcamState('permission_denied');
        setCameraError('Camera permission denied. Allow webcam access in browser settings for automatic gate capture.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
        setWebcamState('unavailable');
        setCameraError('No built-in webcam detected on this device.');
      } else {
        setWebcamState('error');
        setCameraError(err?.message || 'Unable to initialize laptop webcam.');
      }
      setStreamActive(false);
    }
  }, []);

  // Request camera permission automatically when SAFEHUB opens
  useEffect(() => {
    startCamera();

    const handleDeviceChange = async () => {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const hasVideo = devices.some((d) => d.kind === 'videoinput');
      if (!hasVideo && streamRef.current) {
        stopCamera();
        setWebcamState('disconnected');
        setCameraError('Webcam was unplugged or disconnected.');
      }
    };

    navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);

    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
      stopCamera();
      if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
    };
  }, [startCamera, stopCamera]);

  const startCooldown = useCallback((seconds: number) => {
    setCooldownSec(seconds);
    if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
    cooldownTimerRef.current = setInterval(() => {
      setCooldownSec((prev) => {
        if (prev <= 1) {
          if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
          setWebcamState((curr) => (streamRef.current ? 'ready' : curr));
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  // Capture a real frame from the active laptop webcam video stream
  const captureWebcamFrame = useCallback((eventType: GateDirection): string | null => {
    const video = hiddenVideoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !streamRef.current) return null;
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Forensic overlay stamp (non-biometric)
    const pin = eventType === 'EXITED' ? 27 : 33;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.68)';
    ctx.fillRect(10, canvas.height - 36, Math.min(460, canvas.width - 20), 26);
    ctx.font = '13px monospace';
    ctx.fillStyle = eventType === 'EXITED' ? '#F59E0B' : '#10B981';
    ctx.fillText(`SAFEHUB ${eventType} (GPIO ${pin}) | ${new Date().toISOString()}`, 16, canvas.height - 18);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    if (!dataUrl || dataUrl.length < 1000) return null;
    return dataUrl;
  }, []);

  const handleGateEvent = useCallback(
    async (rawEvent: GateRtdbEvent, badgeId?: string) => {
      const now = Date.now();
      const eventType: GateDirection =
        rawEvent.eventType === 'EXITED' || rawEvent.state === 'EXITING' || rawEvent.sensor === 'IR2_EXIT'
          ? 'EXITED'
          : 'ENTERED';
      const pin = eventType === 'EXITED' ? 27 : 33;
      const shelterId = rawEvent.shelterId || 'shelter_central_high';

      // Discard stale RTDB events from before page load
      if (rawEvent.timestamp && now - rawEvent.timestamp > STALE_EVENT_MS) {
        return;
      }

      // Duplicate eventId prevention
      if (processedEventIdsRef.current.has(rawEvent.eventId)) {
        return;
      }

      // Cooldown check per direction (prevents rapid duplicate captures from IR bounce)
      const lastDirTs = lastDirectionTriggerRef.current[eventType] || 0;
      if (now - lastDirTs < COOLDOWN_SECONDS * 1000) {
        return;
      }

      processedEventIdsRef.current.add(rawEvent.eventId);
      if (processedEventIdsRef.current.size > 200) {
        processedEventIdsRef.current.clear();
        processedEventIdsRef.current.add(rawEvent.eventId);
      }
      lastDirectionTriggerRef.current[eventType] = now;

      setLastEventTime(now);
      setWebcamState('capturing');

      // Short delay (200ms) for person in doorway to be framed
      setTimeout(async () => {
        const photo = captureWebcamFrame(eventType);
        if (!photo) {
          setWebcamState(streamRef.current ? 'error' : 'unavailable');
          setCameraError('Could not capture webcam frame (camera not ready or disconnected).');
          return;
        }

        setLastCapturedPhoto(photo);
        setWebcamState('uploading');

        let uploadOk = false;
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            const resp = await fetch('/api/shelter/entrance/capture', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                image: photo,
                eventId: rawEvent.eventId,
                deviceId: rawEvent.deviceId || 'SAFEHUB_ESP32_01',
                shelterId,
                eventType,
                pin,
                occupancy: rawEvent.occupancy,
                timestamp: rawEvent.timestamp || now,
                badgeId,
                simulated: Boolean(rawEvent.simulated)
              })
            });

            if (resp.ok) {
              const data = await resp.json();
              setLastCaptureResult({
                ...data,
                capturedAt: now,
                photoPreview: photo
              });
              setActivityVersion((v) => v + 1);
              uploadOk = true;
              break;
            }
          } catch (err) {
            console.warn(`[GateCamera] Upload attempt ${attempt} failed:`, err);
          }
          if (attempt === 1) await new Promise((r) => setTimeout(r, 500));
        }

        if (!uploadOk) {
          setWebcamState('error');
          setCameraError('Failed to upload gate photograph to SAFEHUB backend.');
          return;
        }

        startCooldown(COOLDOWN_SECONDS);
      }, 200);
    },
    [captureWebcamFrame, startCooldown]
  );

  // Subscribe to Firebase RTDB for both unified gate events (GPIO 33 & GPIO 27) and legacy entrance arrival
  useEffect(() => {
    const gateRef = ref(rtdb, 'shelterEvents/gate/latest');
    const arrivalRef = ref(rtdb, 'shelterEvents/entrance/arrival');

    const unsubGate = onValue(
      gateRef,
      (snapshot) => {
        setFirebaseConnected(true);
        if (snapshot.exists()) {
          const val = snapshot.val() as GateRtdbEvent;
          if (val && typeof val === 'object' && val.eventId) {
            handleGateEvent(val);
          }
        }
      },
      () => setFirebaseConnected(false)
    );

    const unsubArrival = onValue(
      arrivalRef,
      (snapshot) => {
        setFirebaseConnected(true);
        if (snapshot.exists()) {
          const val = snapshot.val() as GateRtdbEvent;
          if (val && typeof val === 'object' && val.eventId && val.state === 'APPROACHING') {
            handleGateEvent({ ...val, eventType: 'ENTERED', pin: 33 });
          }
        }
      },
      () => setFirebaseConnected(false)
    );

    return () => {
      unsubGate();
      unsubArrival();
    };
  }, [handleGateEvent]);

  const triggerSimulatedGateEvent = useCallback(
    async (eventType: GateDirection, badgeId?: string) => {
      const now = Date.now();
      const simEvent: GateRtdbEvent = {
        eventId: `${eventType === 'EXITED' ? 'exit' : 'arr'}_sim_${now}`,
        deviceId: 'SAFEHUB_ESP32_01',
        shelterId: 'shelter_central_high',
        eventType,
        pin: eventType === 'EXITED' ? 27 : 33,
        timestamp: now,
        state: eventType === 'EXITED' ? 'EXITING' : 'APPROACHING',
        sensor: eventType === 'EXITED' ? 'IR2_EXIT' : 'IR1_ENTRY',
        simulated: true
      };
      await handleGateEvent(simEvent, badgeId);
    },
    [handleGateEvent]
  );

  return (
    <GateCameraContext.Provider
      value={{
        webcamState,
        streamActive,
        cameraError,
        cameraLabel,
        firebaseConnected,
        cooldownSec,
        lastCapturedPhoto,
        lastCaptureResult,
        lastEventTime,
        activityVersion,
        stream,
        startCamera,
        stopCamera,
        triggerSimulatedGateEvent
      }}
    >
      {/* Persistent off-screen video & canvas keep the laptop webcam ready across all pages */}
      <video
        ref={hiddenVideoRef}
        autoPlay
        playsInline
        muted
        className="fixed -left-[9999px] -top-[9999px] w-px h-px opacity-0 pointer-events-none"
        aria-hidden="true"
      />
      <canvas ref={canvasRef} className="hidden" aria-hidden="true" />
      {children}
    </GateCameraContext.Provider>
  );
};

export function useGateCamera(): GateCameraContextValue {
  const ctx = useContext(GateCameraContext);
  if (!ctx) {
    throw new Error('useGateCamera must be used inside a GateCameraProvider');
  }
  return ctx;
}
