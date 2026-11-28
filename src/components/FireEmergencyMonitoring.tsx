// src/components/FireEmergencyMonitoring.tsx
// Comprehensive Fire Emergency Monitoring & Location Registration for Admin Dashboard

import React, { useState, useEffect } from 'react';
import {
  Flame,
  ShieldCheck,
  AlertTriangle,
  MapPin,
  Clock,
  Send,
  Save,
  CheckCircle,
  ExternalLink,
  Volume2,
  VolumeX,
  Play,
  RotateCcw,
  Radio,
  Bell
} from 'lucide-react';
import { fireAlertService } from '../services/fireAlertService';
import { getDeviceLocation, saveDeviceLocation } from '../services/deviceLocation';
import { emergencyAudio } from '../utils/emergencyAudio';
import type { FireIncident, DeviceLocationConfig } from '../types/fireAlert';
import type { Shelter } from '../types';

interface Props {
  shelters?: Shelter[];
}

export const FireEmergencyMonitoring: React.FC<Props> = ({ shelters = [] }) => {
  const [activeIncident, setActiveIncident] = useState<FireIncident | null>(null);
  const [incidents, setIncidents] = useState<FireIncident[]>([]);
  const [locationConfig, setLocationConfig] = useState<DeviceLocationConfig>({
    deviceId: 'SAFEHUB_ESP32_01',
    shelterId: 'shelter_central_high',
    shelterName: 'Government Central High School Shelter',
    address: '14 MG Road, Ward 8, Central Zone',
    latitude: 12.9750,
    longitude: 77.5980,
    updatedAt: Date.now()
  });

  const [isSavingLoc, setIsSavingLoc] = useState(false);
  const [locSaveSuccess, setLocSaveSuccess] = useState(false);
  const [isSimulating, setIsSimulating] = useState(false);
  const [isMuted, setIsMuted] = useState(emergencyAudio.getMuted());
  const [telegramTestStatus, setTelegramTestStatus] = useState<string | null>(null);

  useEffect(() => {
    fireAlertService.init();

    // Subscribe to active alert
    const unsubActive = fireAlertService.subscribeActiveAlert((active) => {
      setActiveIncident(active);
    });

    // Subscribe to all incidents
    const unsubIncidents = fireAlertService.subscribeIncidents((list) => {
      setIncidents(list);
    });

    // Load registered device location
    getDeviceLocation('SAFEHUB_ESP32_01').then(setLocationConfig);

    return () => {
      unsubActive();
      unsubIncidents();
    };
  }, []);

  const handleShelterSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const selectedId = e.target.value;
    const found = shelters.find((s) => s.id === selectedId);
    if (found) {
      setLocationConfig((prev) => ({
        ...prev,
        shelterId: found.id,
        shelterName: found.name,
        address: found.address,
        latitude: found.coordinates?.lat ?? prev.latitude,
        longitude: found.coordinates?.lng ?? prev.longitude
      }));
    }
  };

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingLoc(true);
    setLocSaveSuccess(false);
    try {
      await saveDeviceLocation(locationConfig);
      setLocSaveSuccess(true);
      setTimeout(() => setLocSaveSuccess(false), 4000);
    } catch (err) {
      console.error('Failed to save device location:', err);
    } finally {
      setIsSavingLoc(false);
    }
  };

  const handleSimulateFire = async () => {
    setIsSimulating(true);
    try {
      await fireAlertService.simulateFireDetection('Controlled simulation test via Admin Dashboard');
    } finally {
      setIsSimulating(false);
    }
  };

  const handleResolveFire = async () => {
    setIsSimulating(true);
    try {
      await fireAlertService.simulateFireResolution();
    } finally {
      setIsSimulating(false);
    }
  };

  const handleTestTelegram = async () => {
    setTelegramTestStatus('Dispatching test alert to Telegram...');
    try {
      const res = await fetch('/api/alerts/fire', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incidentId: `TEST_${Date.now()}`,
          deviceId: 'SAFEHUB_ESP32_01',
          detectedAt: Date.now(),
          location: {
            shelterName: locationConfig.shelterName,
            address: locationConfig.address,
            latitude: locationConfig.latitude,
            longitude: locationConfig.longitude
          },
          flameSensor: {
            detected: true,
            raw: 0,
            status: 'FIRE_DETECTED'
          }
        })
      });
      const data = await res.json();
      if (data.ok) {
        setTelegramTestStatus('✅ Test message successfully delivered to Telegram!');
      } else {
        setTelegramTestStatus(`⚠️ Telegram dispatch returned: ${data.error || 'Check server configuration'}`);
      }
    } catch (err: any) {
      setTelegramTestStatus(`❌ Telegram test failed: ${err.message}`);
    }
    setTimeout(() => setTelegramTestStatus(null), 6000);
  };

  const toggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    emergencyAudio.setMuted(next);
  };

  const formatDuration = (start: number, end: number | null) => {
    const finalEnd = end || Date.now();
    const sec = Math.floor((finalEnd - start) / 1000);
    if (sec < 60) return `${sec}s`;
    const min = Math.floor(sec / 60);
    return `${min}m ${sec % 60}s`;
  };

  const activeCount = incidents.filter((i) => i.status === 'ACTIVE').length;
  const resolvedCount = incidents.filter((i) => i.status === 'RESOLVED').length;

  return (
    <div className="space-y-6">
      {/* 1. Header & Live Status Banner */}
      <div className="p-6 rounded-2xl bg-safe-card border border-safe-border flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <div
              className={`p-2.5 rounded-xl border ${
                activeIncident
                  ? 'bg-red-950/80 text-red-500 border-red-800 animate-pulse'
                  : 'bg-emerald-950/80 text-emerald-400 border-emerald-800'
              }`}
            >
              {activeIncident ? <Flame className="w-6 h-6" /> : <ShieldCheck className="w-6 h-6" />}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold text-white">Fire Emergency Monitoring</h3>
                <span
                  className={`px-2.5 py-0.5 rounded text-xs font-black uppercase tracking-wider ${
                    activeIncident
                      ? 'bg-red-900/80 text-red-100 border border-red-700 animate-pulse'
                      : 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                  }`}
                >
                  {activeIncident ? 'FIRE DETECTED — ALERT ACTIVE' : 'ALL SYSTEMS SAFE'}
                </span>
              </div>
              <p className="text-xs text-gray-400 mt-0.5">
                Target Node: <code className="text-safe-primary font-mono font-bold">SAFEHUB_ESP32_01</code> • Path:{' '}
                <code className="text-gray-300 font-mono">/sensorData/SAFEHUB_ESP32_01</code>
              </p>
            </div>
          </div>
        </div>

        {/* Quick Stats Pill */}
        <div className="flex items-center gap-3 bg-safe-dark/70 border border-safe-border/80 px-4 py-2 rounded-xl text-xs">
          <div>
            <div className="text-gray-400">Active Incidents</div>
            <div className={`font-bold font-mono text-sm ${activeCount > 0 ? 'text-red-400 animate-pulse' : 'text-gray-300'}`}>
              {activeCount}
            </div>
          </div>
          <div className="h-6 w-px bg-safe-border" />
          <div>
            <div className="text-gray-400">Resolved</div>
            <div className="font-bold font-mono text-sm text-emerald-400">{resolvedCount}</div>
          </div>
          <div className="h-6 w-px bg-safe-border" />
          <div>
            <div className="text-gray-400">Total Recorded</div>
            <div className="font-bold font-mono text-sm text-white">{incidents.length}</div>
          </div>
        </div>
      </div>

      {/* 2. Active Fire Alert Emergency Panel (When Active) */}
      {activeIncident && (
        <div className="p-6 rounded-2xl bg-gradient-to-r from-red-950/90 via-red-900/40 to-safe-card border-2 border-red-600 shadow-2xl relative overflow-hidden animate-pulse-subtle">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-lg bg-red-600 text-white animate-bounce">
                  <Flame className="w-5 h-5" />
                </span>
                <span className="text-sm font-black text-red-300 uppercase tracking-widest">
                  CRITICAL INCIDENT: #{activeIncident.id.slice(-8)}
                </span>
              </div>

              <div className="space-y-1">
                <div className="text-lg font-bold text-white flex items-center gap-2">
                  <MapPin className="w-5 h-5 text-red-400" />
                  {activeIncident.deviceLocation.shelterName}
                </div>
                <div className="text-xs text-red-200">
                  Address: {activeIncident.deviceLocation.address}
                </div>
                <div className="text-xs font-mono text-red-300">
                  GPS: {activeIncident.deviceLocation.latitude?.toFixed(5)}, {activeIncident.deviceLocation.longitude?.toFixed(5)}
                </div>
              </div>

              {/* Delivery Matrix */}
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <span className="px-2.5 py-1 rounded-md text-xs font-medium bg-red-900/80 text-red-200 border border-red-700 flex items-center gap-1.5">
                  <Send className="w-3.5 h-3.5 text-sky-400" />
                  Telegram Bot:{' '}
                  <strong className={activeIncident.notifications.telegram.sent ? 'text-emerald-300' : 'text-amber-300'}>
                    {activeIncident.notifications.telegram.sent ? 'Dispatched' : 'Pending/Retry'}
                  </strong>
                </span>

                <span className="px-2.5 py-1 rounded-md text-xs font-medium bg-red-900/80 text-red-200 border border-red-700 flex items-center gap-1.5">
                  <Bell className="w-3.5 h-3.5 text-amber-400" />
                  In-App Broadcast:{' '}
                  <strong className="text-emerald-300">Active (All Users)</strong>
                </span>

                <span className="px-2.5 py-1 rounded-md text-xs font-medium bg-red-900/80 text-red-200 border border-red-700 flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5 text-purple-400" />
                  Sensor Raw: <code className="text-white font-mono">{activeIncident.flameSensor.raw ?? 0}</code>
                </span>
              </div>
            </div>

            {/* Actions */}
            <div className="flex flex-col sm:flex-row lg:flex-col gap-2 w-full lg:w-auto self-end lg:self-center">
              <button
                onClick={toggleMute}
                className="px-4 py-2.5 rounded-xl bg-red-900 hover:bg-red-800 text-white font-bold text-xs flex items-center justify-center gap-2 transition"
              >
                {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 animate-pulse" />}
                {isMuted ? 'Unmute Emergency Siren' : 'Mute Emergency Siren'}
              </button>

              {activeIncident.deviceLocation.latitude && activeIncident.deviceLocation.longitude && (
                <a
                  href={`https://maps.google.com/?q=${activeIncident.deviceLocation.latitude},${activeIncident.deviceLocation.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2.5 rounded-xl bg-safe-dark hover:bg-black text-white font-bold text-xs flex items-center justify-center gap-2 border border-red-700/60 transition"
                >
                  <MapPin className="w-4 h-4 text-red-400" />
                  Open in Google Maps
                  <ExternalLink className="w-3 h-3 text-gray-400" />
                </a>
              )}

              <button
                onClick={handleResolveFire}
                disabled={isSimulating}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg transition"
              >
                <CheckCircle className="w-4 h-4" />
                Resolve Fire Incident
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. Two-Column Grid: Device Location Registration & Testing Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Device Location Settings (7 cols) */}
        <div className="lg:col-span-7 p-6 rounded-2xl bg-safe-card border border-safe-border space-y-4">
          <div className="flex items-center justify-between border-b border-safe-border pb-3">
            <h4 className="text-base font-bold text-white flex items-center gap-2">
              <MapPin className="w-5 h-5 text-safe-primary" />
              Registered Device Location Setting
            </h4>
            <span className="text-[11px] font-mono text-gray-400">Node: {locationConfig.deviceId}</span>
          </div>

          <p className="text-xs text-gray-400">
            Because ESP32 lacks a GPS module, emergency Telegram alerts and in-app broadcasts use this registered shelter location.
          </p>

          <form onSubmit={handleSaveLocation} className="space-y-4">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-300">Assign to Registered Shelter</label>
              <select
                value={locationConfig.shelterId}
                onChange={handleShelterSelect}
                className="w-full bg-safe-dark border border-safe-border rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-safe-primary"
              >
                {shelters.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.address})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-300">Shelter / Facility Display Name</label>
              <input
                type="text"
                value={locationConfig.shelterName}
                onChange={(e) => setLocationConfig({ ...locationConfig, shelterName: e.target.value })}
                className="w-full bg-safe-dark border border-safe-border rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-safe-primary"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-300">Physical Address</label>
              <input
                type="text"
                value={locationConfig.address}
                onChange={(e) => setLocationConfig({ ...locationConfig, address: e.target.value })}
                className="w-full bg-safe-dark border border-safe-border rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-safe-primary"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-gray-300">Latitude</label>
                <input
                  type="number"
                  step="0.00001"
                  value={locationConfig.latitude ?? ''}
                  onChange={(e) =>
                    setLocationConfig({
                      ...locationConfig,
                      latitude: e.target.value ? parseFloat(e.target.value) : null
                    })
                  }
                  className="w-full bg-safe-dark border border-safe-border rounded-xl p-2.5 text-xs text-white font-mono focus:outline-none focus:border-safe-primary"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-gray-300">Longitude</label>
                <input
                  type="number"
                  step="0.00001"
                  value={locationConfig.longitude ?? ''}
                  onChange={(e) =>
                    setLocationConfig({
                      ...locationConfig,
                      longitude: e.target.value ? parseFloat(e.target.value) : null
                    })
                  }
                  className="w-full bg-safe-dark border border-safe-border rounded-xl p-2.5 text-xs text-white font-mono focus:outline-none focus:border-safe-primary"
                  required
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <div className="text-[11px] text-gray-400">
                Last updated:{' '}
                <span className="text-gray-300 font-mono">
                  {new Date(locationConfig.updatedAt).toLocaleTimeString()}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {locSaveSuccess && (
                  <span className="text-xs text-emerald-400 flex items-center gap-1 font-semibold animate-fade-in">
                    <CheckCircle className="w-3.5 h-3.5" /> Saved to Firebase!
                  </span>
                )}
                <button
                  type="submit"
                  disabled={isSavingLoc}
                  className="px-4 py-2 bg-safe-primary hover:bg-red-700 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 transition shadow"
                >
                  <Save className="w-3.5 h-3.5" />
                  {isSavingLoc ? 'Saving...' : 'Save Location to Firebase'}
                </button>
              </div>
            </div>
          </form>
        </div>

        {/* Testing & Verification Lab (5 cols) */}
        <div className="lg:col-span-5 p-6 rounded-2xl bg-safe-card border border-safe-border space-y-4">
          <div className="border-b border-safe-border pb-3">
            <h4 className="text-base font-bold text-white flex items-center gap-2">
              <RotateCcw className="w-5 h-5 text-amber-400" />
              Controlled Alert Testing Lab
            </h4>
            <p className="text-xs text-gray-400 mt-1">
              Verify the complete end-to-end fire alert pipeline safely without lighting physical fire.
            </p>
          </div>

          <div className="space-y-3">
            {/* Simulate Fire Detection Button */}
            <div className="p-3.5 rounded-xl bg-safe-dark border border-safe-border space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Flame className="w-4 h-4 text-red-500" />
                  Test Fire Detection Trigger
                </span>
                <span className="text-[10px] text-gray-500 uppercase font-mono">Simulate</span>
              </div>
              <p className="text-[11px] text-gray-400">
                Simulates state change SAFE &rarr; FIRE_DETECTED, plays alarm, triggers Telegram & in-app alerts.
              </p>
              <button
                type="button"
                onClick={handleSimulateFire}
                disabled={isSimulating || activeIncident !== null}
                className="w-full py-2 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1.5 transition"
              >
                <Play className="w-3.5 h-3.5" />
                {activeIncident ? 'Fire Alert Already Active' : 'Trigger Fire Detection Test'}
              </button>
            </div>

            {/* Resolve Simulated Fire Button */}
            <div className="p-3.5 rounded-xl bg-safe-dark border border-safe-border space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  Resolve Active Alert
                </span>
                <span className="text-[10px] text-gray-500 uppercase font-mono">Reset</span>
              </div>
              <p className="text-[11px] text-gray-400">
                Simulates state change FIRE_DETECTED &rarr; SAFE, shuts off alarm siren and marks incident resolved.
              </p>
              <button
                type="button"
                onClick={handleResolveFire}
                disabled={isSimulating || activeIncident === null}
                className="w-full py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1.5 transition"
              >
                <CheckCircle className="w-3.5 h-3.5" />
                Clear Fire (Return to Safe)
              </button>
            </div>

            {/* Direct Telegram Dispatch Verification */}
            <div className="p-3.5 rounded-xl bg-safe-dark border border-safe-border space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Send className="w-4 h-4 text-sky-400" />
                  Test Telegram Automation
                </span>
                <span className="text-[10px] text-gray-500 uppercase font-mono">Direct API</span>
              </div>
              <p className="text-[11px] text-gray-400">
                Directly sends the exact formatted fire emergency template to your configured Telegram channel.
              </p>
              <button
                type="button"
                onClick={handleTestTelegram}
                className="w-full py-2 bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs rounded-lg flex items-center justify-center gap-1.5 transition"
              >
                <Send className="w-3.5 h-3.5" />
                Send Test Alert to Telegram
              </button>

              {telegramTestStatus && (
                <div className="text-[11px] font-mono text-gray-200 bg-safe-card p-2 rounded-lg border border-safe-border animate-fade-in">
                  {telegramTestStatus}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 4. Fire Incident History Table */}
      <div className="p-6 rounded-2xl bg-safe-card border border-safe-border space-y-4">
        <div className="flex items-center justify-between border-b border-safe-border pb-3">
          <div className="flex items-center gap-2">
            <Clock className="w-5 h-5 text-safe-primary" />
            <h4 className="text-base font-bold text-white">Fire Incident Database & History</h4>
          </div>
          <span className="text-xs font-mono text-gray-400">Total: {incidents.length} recorded</span>
        </div>

        {incidents.length === 0 ? (
          <div className="text-center py-8 text-gray-500 text-xs">
            No fire incidents recorded. All historical logs are clear.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-safe-dark/70 text-gray-400 uppercase text-[10px] font-mono border-b border-safe-border">
                <tr>
                  <th className="py-2.5 px-3">Incident ID</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Location</th>
                  <th className="py-2.5 px-3">Detected At</th>
                  <th className="py-2.5 px-3">Duration</th>
                  <th className="py-2.5 px-3">Telegram</th>
                  <th className="py-2.5 px-3">In-App</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-safe-border/50 text-gray-300">
                {incidents.map((inc) => (
                  <tr key={inc.id} className="hover:bg-safe-dark/50 transition">
                    <td className="py-3 px-3 font-mono font-bold text-white">
                      #{inc.id.slice(-8)}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                          inc.status === 'ACTIVE'
                            ? 'bg-red-950 text-red-400 border border-red-800 animate-pulse'
                            : 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                        }`}
                      >
                        {inc.status}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-white">{inc.deviceLocation?.shelterName || 'Shelter'}</div>
                      <div className="text-[11px] text-gray-400 truncate max-w-xs">{inc.deviceLocation?.address}</div>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-gray-300">
                      {new Date(inc.detectedAt).toLocaleTimeString()}
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-gray-400">
                      {formatDuration(inc.detectedAt, inc.resolvedAt)}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`text-[11px] font-mono ${
                          inc.notifications?.telegram?.sent ? 'text-emerald-400' : 'text-gray-500'
                        }`}
                      >
                        {inc.notifications?.telegram?.sent ? '✓ Delivered' : 'Pending'}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`text-[11px] font-mono ${
                          inc.notifications?.inApp?.broadcast ? 'text-emerald-400' : 'text-gray-500'
                        }`}
                      >
                        {inc.notifications?.inApp?.broadcast ? '✓ Broadcast' : '—'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
