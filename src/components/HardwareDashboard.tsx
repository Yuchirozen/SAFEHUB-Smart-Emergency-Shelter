import React, { useState, useEffect } from 'react';
import {
  Cpu,
  Wifi,
  Thermometer,
  Droplets,
  Flame,
  Users,
  Radio,
  Volume2,
  Mic,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Clock,
  ShieldAlert,
  Send,
  Zap,
  Power,
  Activity,
  ArrowRight,
  ArrowLeft,
  BellOff,
  Signal
} from 'lucide-react';
import type { FirestoreHardwareState, HardwareEvent } from '../types/hardware';
import {
  subscribeHardwareState,
  subscribeHardwareEvents,
  buildSimulatedHardwareState,
  isDeviceOnline,
  formatUptime
} from '../services/hardware';
import {
  subscribeEsp32RealtimeSensors,
  formatSensorTimestamp,
  formatRelativeTime,
  computeHeatIndexC
} from '../services/realtimeSensors';
import type { SensorListenerState } from '../services/realtimeSensors';
import type { Shelter } from '../types';

interface HardwareDashboardProps {
  shelters?: Shelter[];
  deviceId?: string;
  onRefresh?: () => void;
}

export const HardwareDashboard: React.FC<HardwareDashboardProps> = ({
  shelters = [],
  deviceId = 'SAFEHUB_ESP32_01',
  onRefresh
}) => {
  const [hardwareState, setHardwareState] = useState<FirestoreHardwareState | null>(null);
  const [events, setEvents] = useState<HardwareEvent[]>([]);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'telemetry' | 'leo' | 'events'>('overview');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Live Firebase Realtime Database Sensor State (Path: sensorData/SAFEHUB_ESP32_01)
  const [realtimeSensor, setRealtimeSensor] = useState<SensorListenerState>({
    data: null,
    telemetry: null,
    status: 'CONNECTING',
    lastUpdatedText: 'Connecting to Firebase Realtime Database...',
    secondsSinceLastUpdate: null,
    errorMessage: null,
    isLoading: true
  });

  // Poll backend REST endpoint as primary live source, with Firestore listener as real-time backing
  const fetchLiveState = async () => {
    try {
      const res = await fetch(`/api/hardware/state/${deviceId}`);
      if (res.ok) {
        const data = await res.json();
        if (data.ok && data.state) {
          setHardwareState(data.state);
          return;
        }
      }
    } catch {
      // Backend offline or unreachable
    }

    // Fallback to initial simulated placeholder if no hardware connected yet
    if (!hardwareState) {
      setHardwareState(buildSimulatedHardwareState({ deviceId }));
    }
  };

  const fetchLiveEvents = async () => {
    try {
      const res = await fetch(`/api/hardware/events?deviceId=${deviceId}`);
      if (res.ok) {
        const data = await res.json();
        if (data.ok && Array.isArray(data.events)) {
          setEvents(data.events);
        }
      }
    } catch {}
  };

  useEffect(() => {
    fetchLiveState();
    fetchLiveEvents();

    // Setup periodic polling interval (4 seconds)
    const interval = setInterval(() => {
      fetchLiveState();
      fetchLiveEvents();
    }, 4000);

    // Setup Firestore listener
    const unsubState = subscribeHardwareState(deviceId, (s) => {
      if (s) setHardwareState(s);
    });

    const unsubEvents = subscribeHardwareEvents(deviceId, setEvents);

    // Setup Firebase Realtime Database Live Listener for physical ESP32
    const unsubRealtime = subscribeEsp32RealtimeSensors(deviceId, (rtdbState) => {
      setRealtimeSensor(rtdbState);
    });

    // 1-second live ticker to keep relative time and 30-second stale detection accurate
    const ticker = setInterval(() => {
      setRealtimeSensor((prev) => {
        if (!prev.data || !prev.data.timestamp) return prev;
        const ageMs = Date.now() - prev.data.timestamp;
        const secondsAgo = Math.floor(ageMs / 1000);
        const isLive = ageMs <= 30000;
        const newStatus = isLive ? 'ONLINE' : 'OFFLINE';
        return {
          ...prev,
          status: newStatus,
          lastUpdatedText: formatRelativeTime(prev.data.timestamp),
          secondsSinceLastUpdate: secondsAgo
        };
      });
    }, 1000);

    return () => {
      clearInterval(interval);
      clearInterval(ticker);
      unsubState();
      unsubEvents();
      unsubRealtime();
    };
  }, [deviceId]);

  // Handle clearing active emergency on the hardware node
  const handleClearEmergency = async () => {
    setActionLoading('clear');
    try {
      const res = await fetch('/api/hardware/emergency/clear', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Key': 'safehub-simulated-dev-key'
        },
        body: JSON.stringify({ deviceId })
      });
      if (res.ok) {
        setStatusMessage('Emergency cleared on node & alarm buzzer deactivated');
        fetchLiveState();
      }
    } catch (err: any) {
      setStatusMessage('Error clearing emergency: ' + err.message);
    } finally {
      setActionLoading(null);
      setTimeout(() => setStatusMessage(null), 3000);
    }
  };

  // Trigger manual flame simulation
  const handleTriggerFlame = async (active: boolean) => {
    setActionLoading('flame');
    try {
      await fetch('/api/hardware/flame', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Key': 'safehub-simulated-dev-key'
        },
        body: JSON.stringify({
          deviceId,
          shelterId: hardwareState?.shelterId || 'shelter_central_high',
          flameDetected: active,
          rawAnalog: active ? 850 : 3900,
          locationName: 'Primary Shelter Hallway',
          simulated: true
        })
      });
      fetchLiveState();
      fetchLiveEvents();
    } catch (err: any) {
      setStatusMessage('Error: ' + err.message);
    } finally {
      setActionLoading(null);
    }
  };

  // Trigger manual IR gate simulation (entry or exit)
  const handleSimulateIr = async (direction: 'entry' | 'exit') => {
    setActionLoading('ir_' + direction);
    try {
      await fetch('/api/hardware/occupancy', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Key': 'safehub-simulated-dev-key'
        },
        body: JSON.stringify({
          deviceId,
          shelterId: hardwareState?.shelterId || 'shelter_central_high',
          direction,
          countDelta: direction === 'entry' ? 1 : -1,
          ir1Triggered: true,
          ir2Triggered: true,
          simulated: true
        })
      });
      fetchLiveState();
      fetchLiveEvents();
    } catch (err: any) {
      setStatusMessage('Error: ' + err.message);
    } finally {
      setActionLoading(null);
    }
  };

  // Trigger manual LEO voice query test
  const handleLeoQuery = async (queryText: string) => {
    setActionLoading('leo');
    try {
      const res = await fetch('/api/hardware/leo/query', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Key': 'safehub-simulated-dev-key'
        },
        body: JSON.stringify({
          deviceId,
          shelterId: hardwareState?.shelterId || 'shelter_central_high',
          transcribedText: queryText,
          contextType: 'shelter_status'
        })
      });
      const data = await res.json();
      if (data.ok) {
        setStatusMessage(`LEO Replied: "${data.reply}"`);
      }
      fetchLiveState();
      fetchLiveEvents();
    } catch (err: any) {
      setStatusMessage('Error querying LEO: ' + err.message);
    } finally {
      setActionLoading(null);
    }
  };

  // Effective online status prioritizes real physical ESP32 data from Firebase Realtime Database
  const isRtdbOnline = realtimeSensor.status === 'ONLINE';
  const effectiveStatus = realtimeSensor.data
    ? realtimeSensor.status
    : isDeviceOnline(hardwareState)
    ? 'ONLINE'
    : realtimeSensor.status;

  const displayTemp = realtimeSensor.telemetry?.dht11?.temperature ?? realtimeSensor.data?.temperature ?? hardwareState?.dht22TempC ?? null;
  const displayHumidity = realtimeSensor.telemetry?.dht11?.humidity ?? realtimeSensor.data?.humidity ?? hardwareState?.dht22Humidity ?? null;
  const sensorModel = realtimeSensor.data?.sensor || 'DHT11';

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 text-slate-100 shadow-xl backdrop-blur-sm relative overflow-hidden">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className={`p-3.5 rounded-xl border ${
              effectiveStatus === 'ONLINE'
                ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-400'
                : effectiveStatus === 'CONNECTING'
                ? 'bg-blue-950/60 border-blue-500/50 text-blue-400'
                : 'bg-rose-950/60 border-rose-500/50 text-rose-400'
            }`}>
              <Cpu className="w-8 h-8" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-xl font-bold tracking-tight text-white">
                  ESP32 Unified Edge Node
                </h2>
                {effectiveStatus === 'CONNECTING' ? (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold flex items-center gap-1.5 bg-blue-500/10 text-blue-400 border border-blue-500/30">
                    <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping" />
                    CONNECTING
                  </span>
                ) : effectiveStatus === 'ONLINE' ? (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold flex items-center gap-1.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 shadow-sm shadow-emerald-950">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    ONLINE (LIVE)
                  </span>
                ) : effectiveStatus === 'ERROR' ? (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold flex items-center gap-1.5 bg-rose-500/10 text-rose-400 border border-rose-500/30">
                    <XCircle className="w-3.5 h-3.5 text-rose-400" />
                    ERROR
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold flex items-center gap-1.5 bg-amber-500/10 text-amber-400 border border-amber-500/30">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    OFFLINE (STALE)
                  </span>
                )}
                {hardwareState?.simMode && (
                  <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-purple-950 text-purple-300 border border-purple-800 uppercase tracking-wider">
                    SIM / DEMO
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 font-mono mt-0.5">
                Device ID: <span className="text-cyan-300 font-bold">{deviceId}</span> | RTDB Path: <span className="text-slate-300">sensorData/{deviceId}</span> | Shelter: <span className="text-amber-300">{hardwareState?.shelterId || 'shelter_central_high'}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {hardwareState?.emergencyActive && (
              <button
                onClick={handleClearEmergency}
                disabled={actionLoading === 'clear'}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-xl text-xs font-bold transition flex items-center gap-2 shadow-lg shadow-amber-950/60 animate-bounce"
              >
                <BellOff className="w-4 h-4" />
                CLEAR ACTIVE ALARM
              </button>
            )}
            <button
              onClick={() => { fetchLiveState(); fetchLiveEvents(); }}
              className="p-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl border border-slate-700 transition"
              title="Refresh telemetry"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Status Notification Toast */}
        {statusMessage && (
          <div className="mt-4 p-3 bg-cyan-950/70 border border-cyan-800/80 rounded-xl text-cyan-200 text-xs flex items-center gap-2 animate-in fade-in">
            <CheckCircle2 className="w-4 h-4 text-cyan-400 flex-shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {/* Quick Diagnostic Ribbon */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5 pt-4 border-t border-slate-800/80 text-xs">
          <div className="flex items-center gap-2">
            <Wifi className="w-4 h-4 text-sky-400" />
            <span className="text-slate-400">Wi-Fi RSSI:</span>
            <span className="font-mono text-slate-200 font-semibold">
              {hardwareState?.wifiRssi ? `${hardwareState.wifiRssi} dBm` : 'Connected'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-amber-400" />
            <span className="text-slate-400">Sensor Model:</span>
            <span className="font-mono text-slate-200 font-semibold uppercase">
              {sensorModel}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-indigo-400" />
            <span className="text-slate-400">Data Stream:</span>
            <span className="font-mono text-slate-200 font-semibold truncate">
              {realtimeSensor.lastUpdatedText}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-400" />
            <span className="text-slate-400">Last Pulse:</span>
            <span className="font-mono text-slate-200 font-semibold">
              {realtimeSensor.data?.timestamp
                ? formatSensorTimestamp(realtimeSensor.data.timestamp)
                : hardwareState?.lastHeartbeatAt
                ? new Date(hardwareState.lastHeartbeatAt).toLocaleTimeString()
                : 'Awaiting sync'}
            </span>
          </div>
        </div>
      </div>

      {/* Sensor Grid: Live Realtime DHT, Flame, Dual-IR, GSM, Buzzer, LEO */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {/* 1. Real-time DHT Environmental Sensor Card (Firebase Realtime Database) */}
        <div className={`bg-slate-900 border rounded-2xl p-5 text-slate-100 shadow-lg space-y-4 transition ${
          realtimeSensor.status === 'ONLINE'
            ? 'border-emerald-500/50 shadow-emerald-950/20'
            : realtimeSensor.status === 'ERROR'
            ? 'border-rose-500/50'
            : 'border-slate-800'
        }`}>
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <div className={`p-2 rounded-lg border ${
                realtimeSensor.status === 'ONLINE'
                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                  : 'bg-sky-500/10 text-sky-400 border-sky-500/20'
              }`}>
                <Thermometer className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <h3 className="font-bold text-sm text-white">
                    {sensorModel} Environmental Telemetry
                  </h3>
                  <span className="px-1.5 py-0.2 rounded text-[9px] font-mono font-bold bg-cyan-950 text-cyan-300 border border-cyan-800">
                    REALTIME DB
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 font-mono">
                  Path: <span className="text-cyan-300">sensorData/{deviceId}</span>
                </p>
              </div>
            </div>

            {/* Status Badge */}
            {realtimeSensor.status === 'CONNECTING' ? (
              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-500/10 text-blue-400 border border-blue-500/30 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-ping" />
                CONNECTING
              </span>
            ) : realtimeSensor.status === 'ONLINE' ? (
              <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 flex items-center gap-1.5 shadow-sm shadow-emerald-950">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                ONLINE (LIVE)
              </span>
            ) : realtimeSensor.status === 'ERROR' ? (
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/10 text-rose-400 border border-rose-500/30 flex items-center gap-1">
                <XCircle className="w-3 h-3 text-rose-400" />
                ERROR
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/30 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                OFFLINE (STALE)
              </span>
            )}
          </div>

          {/* Loading state indicator */}
          {realtimeSensor.isLoading && !realtimeSensor.data ? (
            <div className="py-8 text-center space-y-2">
              <div className="inline-block animate-spin text-cyan-400">
                <RefreshCw className="w-6 h-6" />
              </div>
              <p className="text-xs text-slate-400 font-mono">Listening to Firebase Realtime Database stream...</p>
            </div>
          ) : (
            <>
              {/* Live Temperature & Humidity Metric Cards */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 bg-slate-950/70 border border-slate-800/80 rounded-xl relative overflow-hidden">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="flex items-center gap-1">
                      <Thermometer className="w-3.5 h-3.5 text-rose-400" /> Temperature
                    </span>
                    <span className="text-[10px] text-slate-500 font-mono">°C / °F</span>
                  </div>
                  <div className="text-2xl font-bold font-mono text-white mt-1">
                    {displayTemp !== null ? `${displayTemp.toFixed(1)}°C` : '--'}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                    {displayTemp !== null ? `${((displayTemp * 9) / 5 + 32).toFixed(1)}°F` : '--'}
                  </div>
                </div>

                <div className="p-3 bg-slate-950/70 border border-slate-800/80 rounded-xl relative overflow-hidden">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="flex items-center gap-1">
                      <Droplets className="w-3.5 h-3.5 text-cyan-400" /> Humidity
                    </span>
                    <span className="text-[10px] text-slate-500 font-mono">% RH</span>
                  </div>
                  <div className="text-2xl font-bold font-mono text-white mt-1">
                    {displayHumidity !== null ? `${displayHumidity.toFixed(1)}%` : '--'}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                    Relative Humidity
                  </div>
                </div>
              </div>

              {/* Heat Index & Real-time Timestamp Footer */}
              <div className="space-y-2 pt-1">
                <div className="p-2.5 bg-slate-950/40 rounded-lg border border-slate-800/50 flex items-center justify-between text-xs">
                  <span className="text-slate-400">Heat Index (Estimated):</span>
                  <span className="font-mono text-amber-300 font-semibold">
                    {displayTemp !== null && displayHumidity !== null
                      ? `${computeHeatIndexC(displayTemp, displayHumidity).toFixed(1)}°C`
                      : 'Optimal'}
                  </span>
                </div>

                {/* Freshness & Timestamp Banner */}
                <div className={`p-2.5 rounded-lg border text-xs flex items-center justify-between font-mono ${
                  realtimeSensor.status === 'ONLINE'
                    ? 'bg-emerald-950/30 border-emerald-900/50 text-emerald-300'
                    : realtimeSensor.status === 'ERROR'
                    ? 'bg-rose-950/30 border-rose-900/50 text-rose-300'
                    : 'bg-amber-950/30 border-amber-900/50 text-amber-300'
                }`}>
                  <div className="flex items-center gap-1.5 truncate">
                    <Clock className="w-3.5 h-3.5 flex-shrink-0" />
                    <span className="truncate">
                      {realtimeSensor.data?.timestamp
                        ? `Last sync: ${formatSensorTimestamp(realtimeSensor.data.timestamp)} (${realtimeSensor.lastUpdatedText})`
                        : realtimeSensor.lastUpdatedText}
                    </span>
                  </div>
                  {realtimeSensor.secondsSinceLastUpdate !== null && (
                    <span className="text-[10px] font-bold flex-shrink-0 ml-2">
                      {realtimeSensor.secondsSinceLastUpdate <= 30
                        ? `⚡ LIVE (< 30s)`
                        : `⏱ ${realtimeSensor.secondsSinceLastUpdate}s stale`}
                    </span>
                  )}
                </div>

                {/* Offline Warning Notice if Stale */}
                {realtimeSensor.status === 'OFFLINE' && realtimeSensor.data && (
                  <div className="text-[11px] text-amber-400/90 flex items-center gap-1.5 px-1 font-mono">
                    <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 text-amber-400" />
                    <span>No update in last 30s. Ensure ESP32 is powered on & connected to Wi-Fi.</span>
                  </div>
                )}

                {/* Error Banner */}
                {realtimeSensor.status === 'ERROR' && (
                  <div className="text-[11px] text-rose-400 flex items-center gap-1.5 px-1 font-mono">
                    <XCircle className="w-3.5 h-3.5 flex-shrink-0 text-rose-400" />
                    <span>{realtimeSensor.errorMessage}</span>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* 2. Optical Flame Sensor Card — reads real RTDB telemetry */}
        {(() => {
          const flameTelemetry = realtimeSensor.telemetry?.flameSensor;
          const rtdbFlame = flameTelemetry?.connected === true;
          const flameDetected = rtdbFlame
            ? (flameTelemetry!.detected || flameTelemetry!.flameDetected || flameTelemetry!.status === 'FIRE_DETECTED')
            : (hardwareState?.flameDetected ?? false);
          const flameRaw = rtdbFlame ? (flameTelemetry!.raw ?? null) : (hardwareState?.flameRaw ?? null);
          return (
        <div className={`bg-slate-900 border rounded-2xl p-5 text-slate-100 shadow-lg space-y-4 transition ${flameDetected ? 'border-red-500/80 bg-red-950/20' : 'border-slate-800'}`}>
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <div className={`p-2 rounded-lg border ${flameDetected ? 'bg-red-500/20 text-red-400 border-red-500/40 animate-pulse' : 'bg-amber-500/10 text-amber-400 border-amber-500/20'}`}>
                <Flame className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-white">Optical Flame Sensor</h3>
                <p className="text-[11px] text-slate-400 font-mono">
                  {rtdbFlame ? <span className="text-emerald-400">● RTDB Live · GPIO 21</span> : <span className="text-slate-500">IR Combustion Signature</span>}
                </p>
              </div>
            </div>
            <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${flameDetected ? 'bg-red-500 text-white font-extrabold animate-bounce' : rtdbFlame ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-400 border border-slate-700'}`}>
              {flameDetected ? '🔥 FLAME DETECTED' : rtdbFlame ? 'CLEAR (SAFE)' : 'NOT CONNECTED'}
            </span>
          </div>

          {rtdbFlame && flameRaw !== null ? (
          <div className="p-4 bg-slate-950/70 border border-slate-800/80 rounded-xl space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Digital Reading (active-LOW):</span>
              <span className="font-mono font-bold text-white">{flameRaw} {flameRaw === 0 ? '← FIRE' : '← SAFE'}</span>
            </div>
            <div className="w-full bg-slate-800 h-2.5 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${flameDetected ? 'bg-red-500' : 'bg-emerald-500'}`}
                style={{ width: flameDetected ? '100%' : '5%' }}
              />
            </div>
            <div className="flex justify-between text-[10px] text-slate-500 font-mono">
              <span>0 (Flame)</span><span>1 (Clear)</span>
            </div>
          </div>
          ) : !rtdbFlame && flameRaw !== null ? (
          <div className="p-4 bg-slate-950/70 border border-slate-800/80 rounded-xl space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">ADC Optical Reading:</span>
              <span className="font-mono font-bold text-white">{flameRaw} / 4095</span>
            </div>
            <div className="w-full bg-slate-800 h-2.5 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${flameDetected ? 'bg-red-500' : 'bg-emerald-500'}`}
                style={{ width: `${Math.min(100, Math.max(5, (flameRaw / 4095) * 100))}%` }}
              />
            </div>
            <div className="flex justify-between text-[10px] text-slate-500 font-mono">
              <span>0 (Intense Fire)</span><span>Threshold: 1800</span><span>4095 (Dark)</span>
            </div>
          </div>
          ) : (
          <div className="p-4 bg-slate-950/50 border border-dashed border-slate-800 rounded-xl text-center text-xs text-slate-500">
            No live readings — flash firmware to push flame data to Firebase RTDB
          </div>
          )}

          {/* Test Buttons */}
          <div className="flex gap-2">
            <button
              onClick={() => handleTriggerFlame(true)}
              disabled={actionLoading === 'flame'}
              className="flex-1 py-1.5 bg-red-600/20 hover:bg-red-600/30 text-red-300 border border-red-500/40 rounded-lg text-xs font-semibold transition"
            >
              Test Fire Alarm
            </button>
            <button
              onClick={() => handleTriggerFlame(false)}
              disabled={actionLoading === 'flame'}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs transition"
            >
              Clear
            </button>
          </div>
        </div>
          );
        })()}

        {/* 3. Dual-IR Beam State Card — shows real RTDB beam states */}
        {(() => {
          const ir1 = realtimeSensor.telemetry?.irSensor1;
          const ir2 = realtimeSensor.telemetry?.irSensor2;
          const hasRtdbIr = ir1?.connected === true || ir2?.connected === true;
          return (
        <div className={`bg-slate-900 border rounded-2xl p-5 text-slate-100 shadow-lg space-y-4 ${hasRtdbIr ? 'border-indigo-500/40' : 'border-slate-800'}`}>
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-indigo-500/10 text-indigo-400 rounded-lg border border-indigo-500/20">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-white">Dual-IR Beam Gate</h3>
                <p className="text-[11px] text-slate-400 font-mono">
                  {hasRtdbIr ? <span className="text-indigo-400">● RTDB Live · GPIO 33 / 27</span> : <span>Directional Entry &amp; Exit</span>}
                </p>
              </div>
            </div>
            <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${hasRtdbIr ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/30' : 'bg-slate-800 text-slate-400 border border-slate-700'}`}>
              {hasRtdbIr ? 'BEAMS LIVE' : 'AWAITING DATA'}
            </span>
          </div>

          {hasRtdbIr ? (
          <div className="space-y-2">
            <div className={`p-3 rounded-xl border flex items-center justify-between text-xs font-mono ${ir1?.detected ? 'bg-amber-950/40 border-amber-500/40' : 'bg-slate-950/70 border-slate-800'}`}>
              <span className="text-slate-400">IR Sensor 1 (Entry · GPIO 33):</span>
              <span className={`font-bold ${ir1?.connected ? (ir1.detected ? 'text-amber-300' : 'text-emerald-400') : 'text-slate-500'}`}>
                {ir1?.connected ? (ir1.detected ? '⚡ BEAM BROKEN' : '● BEAM CLEAR') : 'NOT CONNECTED'}
              </span>
            </div>
            <div className={`p-3 rounded-xl border flex items-center justify-between text-xs font-mono ${ir2?.detected ? 'bg-amber-950/40 border-amber-500/40' : 'bg-slate-950/70 border-slate-800'}`}>
              <span className="text-slate-400">IR Sensor 2 (Exit · GPIO 27):</span>
              <span className={`font-bold ${ir2?.connected ? (ir2.detected ? 'text-amber-300' : 'text-emerald-400') : 'text-slate-500'}`}>
                {ir2?.connected ? (ir2.detected ? '⚡ BEAM BROKEN' : '● BEAM CLEAR') : 'NOT CONNECTED'}
              </span>
            </div>
            <p className="text-[10px] text-slate-500 text-center pt-1">
              Binary beam states shown. Occupancy counting requires firmware-side directional logic.
            </p>
          </div>
          ) : (
          <div className="p-4 bg-slate-950/70 border border-slate-800/80 rounded-xl space-y-2 text-center">
            <span className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">
              Simulated Shelter Occupancy
            </span>
            <div className="text-3xl font-extrabold font-mono text-white">
              {hardwareState?.irOccupancy ?? 48}
              <span className="text-xs text-slate-400 font-normal"> / {hardwareState?.irCapacity ?? 120} capacity</span>
            </div>
            <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden mt-1">
              <div
                className="bg-indigo-500 h-full transition-all duration-300"
                style={{ width: `${Math.min(100, (((hardwareState?.irOccupancy ?? 48) / (hardwareState?.irCapacity ?? 120)) * 100))}%` }}
              />
            </div>
            <p className="text-[10px] text-slate-500">Flash new firmware to show real IR beam states</p>
          </div>
          )}

          {/* Gate Simulation Buttons */}
          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              onClick={() => handleSimulateIr('entry')}
              disabled={actionLoading === 'ir_entry'}
              className="py-2 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/40 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition"
            >
              <ArrowRight className="w-3.5 h-3.5" /> IR1→IR2 (+1)
            </button>
            <button
              onClick={() => handleSimulateIr('exit')}
              disabled={actionLoading === 'ir_exit'}
              className="py-2 bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/40 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> IR2→IR1 (-1)
            </button>
          </div>
        </div>
          );
        })()}

        {/* 4. GSM SIM800L Cellular Card */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-slate-100 shadow-lg space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-emerald-500/10 text-emerald-400 rounded-lg border border-emerald-500/20">
                <Radio className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-white">GSM 800 Cellular</h3>
                <p className="text-[11px] text-slate-400">Offline SMS Fail-safe</p>
              </div>
            </div>
            <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${hardwareState?.gsmConnected ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30' : 'bg-amber-500/10 text-amber-400 border border-amber-500/30'}`}>
              {hardwareState?.gsmConnected ? 'REGISTERED' : 'SEARCHING'}
            </span>
          </div>

          <div className="p-3.5 bg-slate-950/70 border border-slate-800/80 rounded-xl space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Network Operator:</span>
              <span className="font-semibold text-white font-mono">
                {hardwareState?.gsmNetwork || 'Cellular Grid'}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Signal (AT+CSQ):</span>
              <span className="font-bold font-mono text-cyan-400 flex items-center gap-1">
                <Signal className="w-3.5 h-3.5" /> {hardwareState?.gsmSignal ?? 18} / 31
              </span>
            </div>
          </div>

          <div className="p-2.5 bg-slate-950/40 rounded-lg border border-slate-800/50 text-[11px] text-slate-400">
            Emergency SMS destination configured to primary disaster cell dispatcher (+91 98450 12345).
          </div>
        </div>

        {/* 5. Local Alarm Buzzer Card */}
        <div className={`bg-slate-900 border rounded-2xl p-5 text-slate-100 shadow-lg space-y-4 transition ${hardwareState?.buzzerActive ? 'border-amber-500 bg-amber-950/20' : 'border-slate-800'}`}>
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <div className={`p-2 rounded-lg border ${hardwareState?.buzzerActive ? 'bg-amber-500/20 text-amber-400 border-amber-500/40 animate-pulse' : 'bg-slate-800 text-slate-400 border-slate-700'}`}>
                <Volume2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-white">Alarm Buzzer</h3>
                <p className="text-[11px] text-slate-400">2.4 kHz Piezo Driver</p>
              </div>
            </div>
            <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${hardwareState?.buzzerActive ? 'bg-amber-500 text-slate-950 font-bold animate-pulse' : 'bg-slate-800 text-slate-400'}`}>
              {hardwareState?.buzzerActive ? `ACTIVE (${hardwareState.buzzerPattern.toUpperCase()})` : 'SILENT'}
            </span>
          </div>

          <div className="p-3 bg-slate-950/70 border border-slate-800/80 rounded-xl space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-400">Output Pin:</span>
              <span className="font-mono text-white">GPIO 13 (PWM)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Current Pattern:</span>
              <span className="font-mono text-cyan-300 font-semibold">{hardwareState?.buzzerPattern || 'off'}</span>
            </div>
          </div>

          <button
            onClick={() => handleClearEmergency()}
            disabled={!hardwareState?.buzzerActive}
            className="w-full py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-300 rounded-lg text-xs font-semibold transition"
          >
            Mute Alarm Buzzer
          </button>
        </div>

        {/* 6. LEO Voice Assistant (Laptop Native AI Voice) Card */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-slate-100 shadow-lg space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-purple-500/10 text-purple-400 rounded-lg border border-purple-500/20">
                <Mic className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-white">LEO Voice Assistant</h3>
                <p className="text-[11px] text-slate-400">Laptop Audio • Local Whisper STT</p>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
              OFFLINE STT ACTIVE
            </span>
          </div>

          <div className="p-3 bg-slate-950/70 border border-slate-800/80 rounded-xl space-y-1 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-400">Microphone:</span>
              <span className="text-emerald-400 font-semibold font-mono">Laptop Built-in (Web Audio PCM)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Speakers:</span>
              <span className="text-emerald-400 font-semibold font-mono">Laptop Built-in (TTS Synthesis)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Gatekeeper Trigger:</span>
              <span className="text-amber-300 font-semibold font-mono">ESP32 IR1 (GPIO 33) Arrival</span>
            </div>
          </div>

          {/* Quick Voice Query Simulations */}
          <div className="space-y-1.5">
            <span className="text-[10px] text-slate-400 font-medium">Test LEO Speech Commands:</span>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <button
                onClick={() => handleLeoQuery("What is the shelter status and temperature?")}
                disabled={actionLoading === 'leo'}
                className="p-1.5 bg-purple-950/60 hover:bg-purple-900 text-purple-200 border border-purple-800 rounded-lg text-left truncate transition"
              >
                "Shelter status?"
              </button>
              <button
                onClick={() => handleLeoQuery("Is there any active fire or flood alert?")}
                disabled={actionLoading === 'leo'}
                className="p-1.5 bg-purple-950/60 hover:bg-purple-900 text-purple-200 border border-purple-800 rounded-lg text-left truncate transition"
              >
                "Any fire alert?"
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Real-time Hardware Telemetry & Event Log */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-slate-100 shadow-xl space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-cyan-400" />
            <h3 className="font-bold text-sm text-white">ESP32 Hardware Event Log</h3>
          </div>
          <span className="text-xs text-slate-400 font-mono">
            Showing latest {events.length} telemetry transmissions
          </span>
        </div>

        {events.length === 0 ? (
          <div className="text-center py-8 text-slate-500 text-xs font-mono">
            No events recorded yet. Connect ESP32 or use simulator controls above.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80 max-h-64 overflow-y-auto font-mono text-xs pr-1">
            {events.map((ev) => (
              <div key={ev.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className={`w-2 h-2 rounded-full ${ev.severity === 'critical' ? 'bg-red-400 animate-ping' : ev.severity === 'warning' ? 'bg-amber-400' : 'bg-cyan-400'}`} />
                  <span className="font-bold text-slate-200 uppercase tracking-wider text-[11px]">
                    {ev.eventType.replace(/_/g, ' ')}
                  </span>
                  <span className="text-slate-400 text-[11px] truncate max-w-md">
                    {JSON.stringify(ev.payload)}
                  </span>
                </div>
                <div className="text-slate-500 text-[10px] whitespace-nowrap">
                  {new Date(ev.timestamp).toLocaleTimeString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
