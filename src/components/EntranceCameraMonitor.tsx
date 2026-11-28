// src/components/EntranceCameraMonitor.tsx
// Automatic Laptop Webcam Gate Monitor for SAFEHUB
// Consumes the global GateCameraContext stream (kept active across SAFEHUB)
// Automatically captures photographs when ESP32 IR1 (GPIO 33) or IR2 (GPIO 27) triggers.

import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  VideoOff,
  CheckCircle,
  AlertTriangle,
  RefreshCw,
  Eye,
  Laptop,
  Wifi,
  WifiOff,
  LogIn,
  LogOut as ExitIcon,
  ShieldCheck
} from 'lucide-react';
import { useGateCamera } from '../context/GateCameraContext';
import { GateActivitySection } from './GateActivitySection';

export const EntranceCameraMonitor: React.FC = () => {
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const {
    webcamState,
    streamActive,
    cameraError,
    cameraLabel,
    firebaseConnected,
    cooldownSec,
    lastCapturedPhoto,
    lastCaptureResult,
    lastEventTime,
    stream,
    startCamera,
    triggerSimulatedGateEvent
  } = useGateCamera();

  const [isSimulating, setIsSimulating] = useState<boolean>(false);

  // Attach shared global laptop webcam stream to visible preview video element
  useEffect(() => {
    const video = previewVideoRef.current;
    if (!video) return;
    if (stream) {
      video.srcObject = stream;
      video.play().catch(() => {});
    } else {
      video.srcObject = null;
    }
  }, [stream]);

  const handleSimulate = async (eventType: 'ENTERED' | 'EXITED') => {
    setIsSimulating(true);
    try {
      await triggerSimulatedGateEvent(eventType);
    } finally {
      setIsSimulating(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 lg:p-8 flex flex-col items-center space-y-6">
      {/* Header Banner */}
      <div className="w-full max-w-5xl flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="flex items-center space-x-3">
          <div className="p-2.5 bg-blue-600/20 text-blue-400 rounded-xl border border-blue-500/30">
            <Camera className="w-6 h-6 animate-pulse" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white flex flex-wrap items-center gap-2">
              SAFEHUB Automatic Gate Camera
              <span className="text-xs px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-400 border border-blue-500/30">
                Laptop Built-in Webcam
              </span>
            </h1>
            <p className="text-xs text-slate-400">
              ESP32 IR1 Entrance (GPIO 33) &amp; IR2 Exit (GPIO 27) • Automatic Capture &amp; Telegram Photo Dispatch
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          {firebaseConnected ? (
            <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-400 bg-emerald-950/60 border border-emerald-800/50 px-2.5 py-1 rounded-lg">
              <Wifi className="w-3.5 h-3.5" />
              Firebase RTDB Synced
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-xs font-medium text-amber-400 bg-amber-950/60 border border-amber-800/50 px-2.5 py-1 rounded-lg">
              <WifiOff className="w-3.5 h-3.5" />
              Reconnecting...
            </span>
          )}
        </div>
      </div>

      {/* Browser Notice */}
      <div className="w-full max-w-5xl bg-indigo-950/40 border border-indigo-700/50 rounded-xl p-3.5 text-xs flex items-start gap-3 text-indigo-200">
        <Laptop className="w-5 h-5 text-indigo-400 flex-shrink-0 mt-0.5" />
        <div>
          <span className="font-bold text-white uppercase tracking-wider block mb-0.5">
            Laptop Webcam Active Requirement:
          </span>
          Keep SAFEHUB open in this browser tab so the built-in webcam stream stays active for automatic entrance
          (GPIO 33) and exit (GPIO 27) captures. Photographs are only captured on confirmed IR sensor events.
        </div>
      </div>

      {/* Main Viewfinder Section */}
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Live Laptop Webcam Feed */}
        <div className="lg:col-span-7 flex flex-col space-y-4">
          <div className="relative aspect-video w-full bg-slate-900 rounded-2xl overflow-hidden border border-slate-800 shadow-2xl flex items-center justify-center">
            {cameraError || !streamActive ? (
              <div className="p-6 text-center max-w-md">
                <VideoOff className="w-12 h-12 text-rose-400 mx-auto mb-3" />
                <h3 className="text-sm font-semibold text-white mb-1">
                  {webcamState === 'permission_denied'
                    ? 'Camera Permission Denied'
                    : webcamState === 'disconnected'
                    ? 'Webcam Disconnected'
                    : webcamState === 'unavailable'
                    ? 'Webcam Unavailable'
                    : 'Initializing Webcam...'}
                </h3>
                <p className="text-xs text-slate-400 mb-4">
                  {cameraError || 'Waiting for browser webcam permission...'}
                </p>
                <button
                  onClick={startCamera}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-xs font-medium rounded-lg transition"
                >
                  Enable / Retry Laptop Webcam
                </button>
              </div>
            ) : (
              <>
                <video
                  ref={previewVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />

                {/* Status Pill */}
                <div className="absolute top-3 left-3 flex items-center space-x-2">
                  <div
                    className={`px-3 py-1.5 rounded-full text-xs font-black uppercase tracking-wider backdrop-blur-md border shadow-lg ${
                      webcamState === 'capturing'
                        ? 'bg-yellow-500/25 text-yellow-300 border-yellow-500/50 animate-pulse'
                        : webcamState === 'uploading'
                        ? 'bg-indigo-500/25 text-indigo-300 border-indigo-500/50 animate-pulse'
                        : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    }`}
                  >
                    {webcamState === 'capturing' && 'STATUS: CAPTURING FRAME'}
                    {webcamState === 'uploading' && 'STATUS: UPLOADING & NOTIFYING'}
                    {webcamState === 'ready' &&
                      (cooldownSec > 0
                        ? `STATUS: COOLDOWN (${cooldownSec}s)`
                        : 'STATUS: WEBCAM READY (WAITING FOR IR)')}
                  </div>
                </div>

                <div className="absolute top-3 right-3 bg-slate-900/80 backdrop-blur-md px-2.5 py-1 rounded-lg text-[10px] font-mono text-emerald-400 border border-slate-700 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                  {cameraLabel || 'LAPTOP WEBCAM ACTIVE'}
                </div>
              </>
            )}
          </div>

          {/* Simulation Controls for Testing Both GPIO 33 & GPIO 27 */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 flex flex-wrap gap-2 items-center justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => handleSimulate('ENTERED')}
                disabled={isSimulating || cooldownSec > 0 || !streamActive}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition text-white"
              >
                <LogIn className="w-3.5 h-3.5" />
                Test Entrance (GPIO 33)
              </button>

              <button
                onClick={() => handleSimulate('EXITED')}
                disabled={isSimulating || cooldownSec > 0 || !streamActive}
                className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition text-white"
              >
                <ExitIcon className="w-3.5 h-3.5" />
                Test Exit (GPIO 27)
              </button>

              {!streamActive && (
                <button
                  onClick={startCamera}
                  className="px-3 py-2 bg-blue-600 hover:bg-blue-500 text-xs font-semibold rounded-lg flex items-center gap-1.5 text-white"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Retry Camera
                </button>
              )}
            </div>

            <div className="text-[11px] text-slate-400 font-mono">
              IR1: GPIO 33 • IR2: GPIO 27
            </div>
          </div>
        </div>

        {/* Right Column: Latest Capture & Telegram Result */}
        <div className="lg:col-span-5 flex flex-col space-y-4">
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 flex flex-col space-y-3">
            <h2 className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center justify-between">
              <span>Latest Automatic Gate Capture</span>
              {lastEventTime && (
                <span className="font-mono text-[11px] text-slate-500">
                  {new Date(lastEventTime).toLocaleTimeString()}
                </span>
              )}
            </h2>

            <div className="relative aspect-video w-full bg-slate-950 rounded-xl overflow-hidden border border-slate-800 flex items-center justify-center">
              {lastCapturedPhoto ? (
                <img
                  src={lastCapturedPhoto}
                  alt="Latest Gate Capture"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="text-center p-4 text-slate-600 text-xs">
                  <Eye className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  No gate photos captured in this session yet.
                  <br />
                  <span className="text-[10px] text-slate-500">
                    Captures automatically when GPIO 33 (ENTERED) or GPIO 27 (EXITED) triggers.
                  </span>
                </div>
              )}
            </div>

            {lastCaptureResult && (
              <div
                className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                  lastCaptureResult.eventType === 'ENTERED'
                    ? 'bg-emerald-950/40 border-emerald-600/40 text-emerald-200'
                    : 'bg-amber-950/40 border-amber-600/40 text-amber-200'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold flex items-center gap-1.5">
                    {lastCaptureResult.telegramSent ? (
                      <CheckCircle className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-400" />
                    )}
                    {lastCaptureResult.eventType} (GPIO {lastCaptureResult.pin})
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-black/40 border border-white/10 uppercase">
                    {lastCaptureResult.telegramSent ? 'Telegram Sent' : 'Stored Locally'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-300">
                  Shelter: <b>{lastCaptureResult.shelterId}</b>
                  {lastCaptureResult.occupancy !== undefined && (
                    <> • Occupancy: <b>{lastCaptureResult.occupancy}</b></>
                  )}
                </div>
                {lastCaptureResult.announcement && (
                  <div className="text-[11px] text-slate-400 italic">
                    "{lastCaptureResult.announcement}"
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 text-xs space-y-2">
            <div className="flex items-center space-x-2 text-emerald-400 font-semibold">
              <ShieldCheck className="w-4 h-4" />
              <span>Privacy &amp; Security Policy</span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              • Captures only on confirmed IR events (no continuous recording).<br />
              • No facial recognition or identity guessing.<br />
              • Stored photographs restricted to authorized administrators.
            </p>
          </div>
        </div>
      </div>

      {/* Embedded Gate Activity Section */}
      <div className="w-full max-w-5xl">
        <GateActivitySection />
      </div>
    </div>
  );
};
