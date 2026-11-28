// src/components/FireAlertBanner.tsx
// Prominent, non-intrusive, dismissible top-level Fire Alert Banner
// Visible across all pages in SAFEHUB when an active fire is detected.

import React, { useState, useEffect } from 'react';
import { Flame, AlertTriangle, Volume2, VolumeX, X, ExternalLink, MapPin, CheckCircle, Clock } from 'lucide-react';
import { fireAlertService } from '../services/fireAlertService';
import { emergencyAudio } from '../utils/emergencyAudio';
import type { FireIncident } from '../types/fireAlert';
import { useNavigate } from 'react-router-dom';

export const FireAlertBanner: React.FC = () => {
  const [activeIncident, setActiveIncident] = useState<FireIncident | null>(null);
  const [isDismissed, setIsDismissed] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(emergencyAudio.getMuted());
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [resolvedNotice, setResolvedNotice] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    // Initialize the background listener
    fireAlertService.init();

    const unsub = fireAlertService.subscribeActiveAlert((incident) => {
      if (incident) {
        setActiveIncident(incident);
        setIsDismissed(false); // New fire re-opens banner immediately
      } else {
        // Just transitioned to safe
        setActiveIncident((prev) => {
          if (prev) {
            setResolvedNotice(`Fire incident #${prev.id.slice(-6)} at ${prev.deviceLocation.shelterName} was resolved.`);
            setTimeout(() => setResolvedNotice(null), 8000);
          }
          return null;
        });
      }
    });

    return () => unsub();
  }, []);

  // Update live elapsed counter
  useEffect(() => {
    if (!activeIncident) {
      setElapsedSeconds(0);
      return;
    }
    const updateElapsed = () => {
      const sec = Math.floor((Date.now() - activeIncident.detectedAt) / 1000);
      setElapsedSeconds(sec);
    };
    updateElapsed();
    const interval = setInterval(updateElapsed, 1000);
    return () => clearInterval(interval);
  }, [activeIncident]);

  const toggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    emergencyAudio.setMuted(next);
  };

  const formatElapsed = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m === 0) return `${s}s`;
    return `${m}m ${s}s`;
  };

  // If resolved notice is showing and no active incident
  if (resolvedNotice && !activeIncident) {
    return (
      <div className="bg-emerald-950/90 border-b border-emerald-700/60 text-emerald-200 px-4 py-2.5 backdrop-blur-md shadow-lg transition-all animate-fade-in">
        <div className="max-w-7xl mx-auto flex items-center justify-between text-xs sm:text-sm">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-400" />
            <span className="font-semibold text-white">ALL CLEAR:</span>
            <span>{resolvedNotice}</span>
          </div>
          <button
            onClick={() => setResolvedNotice(null)}
            className="p-1 hover:bg-emerald-900 rounded text-emerald-400 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // If no active incident or user visually dismissed the banner for this session
  if (!activeIncident || isDismissed) {
    return null;
  }

  const { deviceLocation, detectedAt, id } = activeIncident;
  const mapsLink =
    deviceLocation.latitude && deviceLocation.longitude
      ? `https://maps.google.com/?q=${deviceLocation.latitude},${deviceLocation.longitude}`
      : null;

  return (
    <div className="bg-red-950/95 border-b-2 border-red-600 text-white shadow-2xl backdrop-blur-md sticky top-0 z-50 animate-pulse-subtle">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          {/* Left: Fire Alert Indicator */}
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-red-600 text-white animate-bounce shadow-md">
              <Flame className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-black bg-red-800 text-red-100 uppercase tracking-wider animate-pulse">
                  CRITICAL EMERGENCY
                </span>
                <span className="font-bold text-sm text-white tracking-wide">
                  ACTIVE FIRE DETECTED
                </span>
                <span className="text-[11px] font-mono text-red-300 bg-red-900/60 px-1.5 py-0.5 rounded">
                  {id.slice(-6)}
                </span>
              </div>
              <div className="text-xs text-red-200 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="flex items-center gap-1 font-medium">
                  <MapPin className="w-3.5 h-3.5 text-red-400" />
                  {deviceLocation.shelterName} ({deviceLocation.address})
                </span>
                <span className="flex items-center gap-1 text-red-300">
                  <Clock className="w-3 h-3" />
                  Duration: {formatElapsed(elapsedSeconds)}
                </span>
              </div>
            </div>
          </div>

          {/* Right: Controls & Actions */}
          <div className="flex items-center gap-2 self-end sm:self-center">
            {/* Audio Siren Toggle */}
            <button
              onClick={toggleMute}
              title={isMuted ? 'Unmute Emergency Siren' : 'Mute Emergency Siren'}
              className={`p-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                isMuted
                  ? 'bg-red-900/70 text-gray-300 hover:text-white'
                  : 'bg-red-700 text-white hover:bg-red-600 shadow'
              }`}
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 animate-pulse" />}
              <span className="hidden md:inline">{isMuted ? 'Siren Muted' : 'Siren On'}</span>
            </button>

            {/* Google Maps link if available */}
            {mapsLink && (
              <a
                href={mapsLink}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 bg-red-900/80 hover:bg-red-800 text-xs text-red-200 hover:text-white rounded-lg flex items-center gap-1 transition"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Maps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}

            {/* View Sensors Button */}
            <button
              onClick={() => navigate('/sensors')}
              className="px-3 py-1.5 bg-white text-red-900 font-bold text-xs rounded-lg hover:bg-red-50 transition shadow"
            >
              Live Telemetry
            </button>

            {/* Visual Dismiss button (dismisses visually only, does NOT delete incident) */}
            <button
              onClick={() => setIsDismissed(true)}
              title="Dismiss banner visually (Incident remains ACTIVE)"
              className="p-1.5 text-red-300 hover:text-white hover:bg-red-900/80 rounded-lg transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
