// src/components/GateActivitySection.tsx
// Dedicated GATE ACTIVITY dashboard section for SAFEHUB.
// Shows live laptop webcam status, privacy notice, and (for authorized administrators)
// newest-first ENTERED (GPIO 33) and EXITED (GPIO 27) photographs with preview modal & retention controls.

import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Camera,
  VideoOff,
  ShieldAlert,
  ShieldCheck,
  LogIn,
  LogOut as ExitIcon,
  Clock,
  Users,
  Trash2,
  Maximize2,
  X,
  RefreshCw,
  Lock,
  Send
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGateCamera } from '../context/GateCameraContext';

export interface GateActivityRecord {
  eventId: string;
  deviceId: string;
  shelterId: string;
  eventType: 'ENTERED' | 'EXITED';
  pin: number;
  occupancy?: number;
  timestamp: number;
  photoBase64: string;
  verified: boolean;
  registeredName?: string;
  status: 'VERIFIED' | 'UNVERIFIED';
  telegramSent: boolean;
  telegramError?: string;
  simulated?: boolean;
}

export const GateActivitySection: React.FC = () => {
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin';

  const {
    webcamState,
    streamActive,
    cameraError,
    cameraLabel,
    cooldownSec,
    activityVersion,
    startCamera
  } = useGateCamera();

  const [events, setEvents] = useState<GateActivityRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [selectedEvent, setSelectedEvent] = useState<GateActivityRecord | null>(null);
  const [retentionHours, setRetentionHours] = useState<number>(24);
  const [accessNotice, setAccessNotice] = useState<string | null>(null);

  const fetchGateEvents = useCallback(async () => {
    if (!isAdmin) {
      setEvents([]);
      return;
    }

    setLoading(true);
    setAccessNotice(null);
    try {
      const resp = await fetch('/api/shelter/entrance/events', {
        headers: {
          'X-User-Role': 'admin'
        }
      });
      if (resp.ok) {
        const data = await resp.json();
        setEvents(Array.isArray(data.events) ? data.events : []);
        if (data.retention?.retentionHours) {
          setRetentionHours(data.retention.retentionHours);
        }
      } else if (resp.status === 403) {
        setAccessNotice('Administrator authorization required to view stored gate photographs.');
        setEvents([]);
      }
    } catch {
      // Backend unreachable
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  // Refresh automatically whenever a new gate capture finishes or every 6s for admins
  useEffect(() => {
    fetchGateEvents();
    if (!isAdmin) return;
    const interval = setInterval(fetchGateEvents, 6000);
    return () => clearInterval(interval);
  }, [fetchGateEvents, activityVersion, isAdmin]);

  const handleDeleteEvent = async (eventId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isAdmin) return;
    try {
      const resp = await fetch(`/api/shelter/entrance/events/${encodeURIComponent(eventId)}`, {
        method: 'DELETE',
        headers: { 'X-User-Role': 'admin' }
      });
      if (resp.ok) {
        setEvents((prev) => prev.filter((ev) => ev.eventId !== eventId));
        if (selectedEvent?.eventId === eventId) setSelectedEvent(null);
      }
    } catch {}
  };

  const handlePurgeAll = async () => {
    if (!isAdmin) return;
    try {
      const resp = await fetch('/api/shelter/entrance/events', {
        method: 'DELETE',
        headers: { 'X-User-Role': 'admin' }
      });
      if (resp.ok) {
        setEvents([]);
        setSelectedEvent(null);
      }
    } catch {}
  };

  const statusBadge = () => {
    if (cooldownSec > 0) {
      return {
        label: `COOLDOWN (${cooldownSec}s)`,
        cls: 'bg-blue-950/70 text-blue-300 border-blue-700/60'
      };
    }
    switch (webcamState) {
      case 'ready':
        return {
          label: 'WEBCAM READY (AUTO-CAPTURE)',
          cls: 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60'
        };
      case 'capturing':
        return {
          label: 'CAPTURING FRAME...',
          cls: 'bg-amber-950/70 text-amber-300 border-amber-600/60 animate-pulse'
        };
      case 'uploading':
        return {
          label: 'UPLOADING & NOTIFYING...',
          cls: 'bg-indigo-950/70 text-indigo-300 border-indigo-600/60 animate-pulse'
        };
      case 'permission_denied':
        return {
          label: 'CAMERA PERMISSION DENIED',
          cls: 'bg-red-950/70 text-red-300 border-red-700/60'
        };
      case 'disconnected':
        return {
          label: 'CAMERA DISCONNECTED',
          cls: 'bg-red-950/70 text-red-300 border-red-700/60'
        };
      case 'unavailable':
        return {
          label: 'CAMERA UNAVAILABLE',
          cls: 'bg-slate-900 text-slate-300 border-slate-700'
        };
      case 'error':
        return {
          label: 'CAMERA ERROR',
          cls: 'bg-red-950/70 text-red-300 border-red-700/60'
        };
      default:
        return {
          label: 'INITIALIZING WEBCAM...',
          cls: 'bg-slate-900 text-slate-300 border-slate-700'
        };
    }
  };

  const badge = statusBadge();

  return (
    <section
      aria-label="Gate Activity"
      className="bg-safe-card border border-safe-border rounded-2xl p-5 sm:p-6 space-y-4"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-blue-950/70 border border-blue-800/60 text-blue-400">
            <Camera className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-white tracking-wide uppercase">
              GATE ACTIVITY
            </h2>
            <p className="text-xs text-slate-400">
              Automatic Laptop Webcam Capture on ESP32 IR Entrance (GPIO 33) &amp; Exit (GPIO 27)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border flex items-center gap-1.5 ${badge.cls}`}>
            {streamActive ? (
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
            ) : (
              <VideoOff className="w-3.5 h-3.5" />
            )}
            {badge.label}
          </span>

          {!streamActive && (
            <button
              onClick={startCamera}
              className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1 transition"
            >
              <RefreshCw className="w-3 h-3" /> Enable Camera
            </button>
          )}

          <Link
            to="/entrance-camera"
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition"
          >
            Gate Cam View
          </Link>
        </div>
      </div>

      {/* Camera Error / Permission Banner */}
      {cameraError && (
        <div className="p-3 rounded-xl bg-red-950/40 border border-red-800/60 text-xs text-red-200 flex items-center justify-between gap-3">
          <span>{cameraError}</span>
          <button
            onClick={startCamera}
            className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-500 text-white font-semibold shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Privacy & Security Notice */}
      <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            <b>Privacy Notice:</b> Gate photographs are captured only when a confirmed IR sensor event occurs
            (GPIO 33 / GPIO 27). No facial recognition is used. Keep browser open for active capture
            {cameraLabel ? ` (${cameraLabel})` : ''}.
          </span>
        </div>
        <span className="text-[11px] text-slate-400 font-mono">
          Retention: {retentionHours}h auto-purge
        </span>
      </div>

      {/* Admin Controls & Photo Feed */}
      {!isAdmin ? (
        <div className="p-5 rounded-xl bg-slate-900/60 border border-dashed border-slate-700 text-center space-y-1.5">
          <Lock className="w-6 h-6 text-amber-400 mx-auto" />
          <div className="text-sm font-bold text-white">Authorized Administrator Access Only</div>
          <p className="text-xs text-slate-400 max-w-xl mx-auto">
            {accessNotice ||
              'For evacuee privacy and security, stored entrance and exit photographs can only be viewed or deleted by authorized SAFEHUB administrators.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>
              Showing <b>{events.length}</b> captured gate event{events.length === 1 ? '' : 's'} (newest first)
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={fetchGateEvents}
                disabled={loading}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /> Refresh
              </button>
              {events.length > 0 && (
                <button
                  onClick={handlePurgeAll}
                  className="px-2.5 py-1 rounded bg-red-950/70 hover:bg-red-900 text-red-300 border border-red-800/60 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" /> Purge All
                </button>
              )}
            </div>
          </div>

          {events.length === 0 ? (
            <div className="p-8 rounded-xl bg-slate-900/50 border border-dashed border-slate-800 text-center text-xs text-slate-500">
              No gate photographs recorded yet. Photographs will appear here automatically when someone triggers
              the Entrance (GPIO 33) or Exit (GPIO 27) IR sensor.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {events.map((ev) => {
                const isEntered = ev.eventType === 'ENTERED';
                return (
                  <div
                    key={ev.eventId}
                    onClick={() => setSelectedEvent(ev)}
                    className={`group cursor-pointer rounded-xl overflow-hidden border bg-slate-950 transition hover:scale-[1.01] ${
                      isEntered
                        ? 'border-emerald-700/60 hover:border-emerald-500'
                        : 'border-amber-700/60 hover:border-amber-500'
                    }`}
                  >
                    <div className="relative aspect-video bg-slate-900 overflow-hidden">
                      <img
                        src={ev.photoBase64}
                        alt={`Gate ${ev.eventType} at ${new Date(ev.timestamp).toLocaleTimeString()}`}
                        className="w-full h-full object-cover"
                      />
                      <span
                        className={`absolute top-2 left-2 px-2 py-0.5 rounded-md text-[11px] font-extrabold uppercase tracking-wider flex items-center gap-1 shadow ${
                          isEntered
                            ? 'bg-emerald-600 text-white'
                            : 'bg-amber-600 text-white'
                        }`}
                      >
                        {isEntered ? <LogIn className="w-3 h-3" /> : <ExitIcon className="w-3 h-3" />}
                        {ev.eventType}
                      </span>

                      <span className="absolute top-2 right-2 p-1 rounded bg-black/60 text-white opacity-0 group-hover:opacity-100 transition">
                        <Maximize2 className="w-3.5 h-3.5" />
                      </span>
                    </div>

                    <div className="p-3 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between text-slate-300">
                        <span className="flex items-center gap-1 font-mono text-[11px]">
                          <Clock className="w-3 h-3 text-slate-400" />
                          {new Date(ev.timestamp).toLocaleString()}
                        </span>
                        <button
                          onClick={(e) => handleDeleteEvent(ev.eventId, e)}
                          title="Delete photograph"
                          className="p-1 text-slate-500 hover:text-red-400 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>Shelter: <b className="text-slate-200">{ev.shelterId}</b></span>
                        {ev.occupancy !== undefined && (
                          <span className="flex items-center gap-1 text-slate-200 font-semibold">
                            <Users className="w-3 h-3 text-blue-400" />
                            Occ: {ev.occupancy}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between text-[10px] pt-1 border-t border-slate-800/80">
                        <span className="font-mono text-slate-500">GPIO {ev.pin}</span>
                        <span className={`flex items-center gap-1 ${ev.telegramSent ? 'text-emerald-400' : 'text-slate-500'}`}>
                          <Send className="w-2.5 h-2.5" />
                          {ev.telegramSent ? 'Telegram Sent' : 'Local Only'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Large Photograph Preview Modal */}
      {selectedEvent && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSelectedEvent(null)}
        >
          <div
            className="bg-slate-950 border border-slate-700 rounded-2xl max-w-3xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <span
                  className={`px-2.5 py-0.5 rounded text-xs font-extrabold uppercase ${
                    selectedEvent.eventType === 'ENTERED'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-amber-600 text-white'
                  }`}
                >
                  {selectedEvent.eventType}
                </span>
                <span className="text-xs text-slate-300 font-mono">
                  {new Date(selectedEvent.timestamp).toLocaleString()}
                </span>
              </div>
              <button
                onClick={() => setSelectedEvent(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
                aria-label="Close preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-black flex items-center justify-center max-h-[70vh]">
              <img
                src={selectedEvent.photoBase64}
                alt={`Gate ${selectedEvent.eventType}`}
                className="max-h-[70vh] w-auto object-contain"
              />
            </div>

            <div className="px-4 py-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
              <div>
                Shelter: <b>{selectedEvent.shelterId}</b> • Sensor: <b>GPIO {selectedEvent.pin}</b>
                {selectedEvent.occupancy !== undefined && (
                  <> • Occupancy: <b>{selectedEvent.occupancy}</b></>
                )}
              </div>
              <div className="flex items-center gap-2">
                {selectedEvent.telegramSent ? (
                  <span className="text-emerald-400 font-semibold">Telegram Photo Delivered</span>
                ) : (
                  <span className="text-amber-400 flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Telegram Not Sent ({selectedEvent.telegramError || 'not configured'})
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
