import React, { useState, useEffect } from 'react';
import {
  Activity,
  Cpu,
  Thermometer,
  Droplets,
  Flame,
  Users,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  Radio,
  Filter,
  ShieldCheck,
  Info,
  Zap,
  Layers
} from 'lucide-react';
import {
  subscribeEsp32RealtimeSensors,
  formatSensorTimestamp,
  formatRelativeTime
} from '../services/realtimeSensors';
import type { SensorListenerState } from '../services/realtimeSensors';
import type { SensorCardStatus, SensorDefinition } from '../types/hardware';

interface SensorCardModel extends SensorDefinition {
  icon: React.ElementType;
  resolveReading: (rtdbState: SensorListenerState) => {
    status: SensorCardStatus;
    hasData: boolean;
    temperature?: number | null;
    humidity?: number | null;
    primaryValueText: string;
    secondaryValueText?: string | null;
    timestamp: number | null;
    lastUpdatedText: string;
    statusNotice?: string | null;
  };
}

// Expandable Sensor Registry
const SENSOR_REGISTRY: SensorCardModel[] = [
  {
    id: 'dht11',
    name: 'DHT11',
    type: 'Temperature & Humidity',
    category: 'environmental',
    deviceId: 'SAFEHUB_ESP32_01',
    gpioPin: 'GPIO 4 (1-Wire Digital)',
    unit: '°C / % RH',
    description:
      'Digital temperature and relative humidity sensor monitoring ambient conditions inside the emergency shelter to ensure occupant health and safe air quality.',
    icon: Thermometer,
    resolveReading: (rtdb) => {
      if (rtdb.isLoading && !rtdb.data && !rtdb.telemetry) {
        return {
          status: 'CONNECTING',
          hasData: false,
          primaryValueText: 'Connecting...',
          timestamp: null,
          lastUpdatedText: 'Connecting to Firebase...'
        };
      }

      if (rtdb.status === 'ERROR') {
        return {
          status: 'ERROR',
          hasData: false,
          primaryValueText: 'Connection Error',
          timestamp: null,
          lastUpdatedText: 'Firebase connection failed',
          statusNotice: rtdb.errorMessage || 'Database permission denied or network unreachable'
        };
      }

      // Prefer unified telemetry dht11 sub-object (nested schema)
      const dht = rtdb.telemetry?.dht11;
      if (dht) {
        if (!dht.connected || dht.temperature === null || dht.humidity === null) {
          return {
            status: 'NOT_CONNECTED',
            hasData: false,
            primaryValueText: 'No readings available',
            timestamp: rtdb.telemetry?.timestamp || null,
            lastUpdatedText: rtdb.telemetry?.timestamp ? formatRelativeTime(rtdb.telemetry.timestamp) : '—',
            statusNotice: 'DHT11 sensor offline or disconnected from GPIO 4'
          };
        }

        const ts = rtdb.telemetry?.timestamp ?? rtdb.data?.timestamp ?? null;
        return {
          status: rtdb.status,
          hasData: true,
          temperature: dht.temperature,
          humidity: dht.humidity,
          primaryValueText: `${dht.temperature.toFixed(1)}°C`,
          secondaryValueText: `${dht.humidity.toFixed(1)}% RH`,
          timestamp: ts,
          lastUpdatedText: formatRelativeTime(ts ?? 0),
          statusNotice:
            rtdb.status === 'OFFLINE'
              ? 'Readings are stale (> 30s). Verify ESP32 power and Wi-Fi connection.'
              : null
        };
      }

      // Fallback: flat legacy schema (ignore 0.0 placeholders)
      if (
        rtdb.data &&
        typeof rtdb.data.temperature === 'number' &&
        typeof rtdb.data.humidity === 'number' &&
        (rtdb.data.temperature > 0 || rtdb.data.humidity > 0)
      ) {
        return {
          status: rtdb.status,
          hasData: true,
          temperature: rtdb.data.temperature,
          humidity: rtdb.data.humidity,
          primaryValueText: `${rtdb.data.temperature.toFixed(1)}°C`,
          secondaryValueText: `${rtdb.data.humidity.toFixed(1)}% RH`,
          timestamp: rtdb.data.timestamp,
          lastUpdatedText: formatRelativeTime(rtdb.data.timestamp),
          statusNotice:
            rtdb.status === 'OFFLINE'
              ? 'Readings are stale (> 30s). Verify ESP32 power and Wi-Fi connection.'
              : null
        };
      }

      return {
        status: 'AWAITING_DATA',
        hasData: false,
        primaryValueText: 'No readings available',
        timestamp: null,
        lastUpdatedText: 'Awaiting first data push'
      };
    }
  },
  {
    id: 'dht22',
    name: 'DHT22',
    type: 'Temperature & Humidity (High Precision)',
    category: 'environmental',
    deviceId: null, // Physical hardware not currently connected
    gpioPin: 'GPIO 21 (Dedicated 1-Wire Digital)',
    unit: '°C / % RH',
    description:
      'High-precision digital temperature and relative humidity sensor with expanded -40°C to 80°C operating range for secondary climate redundancy.',
    icon: Droplets,
    resolveReading: (rtdb) => {
      // Future expansion: If user firmware transmits dht22 in rawPayload, consume it cleanly
      const raw = rtdb.rawPayload?.dht22 || rtdb.rawPayload?.dht22_temp;
      if (raw && typeof raw.temperature === 'number') {
        return {
          status: rtdb.status,
          hasData: true,
          temperature: raw.temperature,
          humidity: raw.humidity ?? null,
          primaryValueText: `${raw.temperature.toFixed(1)}°C`,
          secondaryValueText: raw.humidity ? `${raw.humidity.toFixed(1)}% RH` : undefined,
          timestamp: raw.timestamp || rtdb.data?.timestamp || null,
          lastUpdatedText: formatRelativeTime(raw.timestamp || rtdb.data?.timestamp || 0)
        };
      }

      // Real state: Sensor not currently transmitting data
      return {
        status: 'NOT_CONNECTED',
        hasData: false,
        primaryValueText: 'No readings available',
        timestamp: null,
        lastUpdatedText: '—'
      };
    }
  },
  {
    id: 'flame',
    name: 'Flame Sensor',
    type: 'Fire / Flame Detection',
    category: 'safety',
    deviceId: 'SAFEHUB_ESP32_01',
    gpioPin: 'GPIO 21 DO / GPIO 35 AO',
    unit: 'Active-LOW Digital / ADC (0–4095)',
    description:
      'High-sensitivity infrared phototransistor module tuned to 760nm–1100nm flame spectrum for early fire hazard detection and local emergency buzzer triggering.',
    icon: Flame,
    resolveReading: (rtdb) => {
      const flame = rtdb.telemetry?.flameSensor;
      if (flame && flame.connected) {
        const isDetected = flame.detected || flame.flameDetected || (flame.status && flame.status.toUpperCase().includes('FIRE'));
        return {
          status: isDetected ? 'ONLINE' : rtdb.status,
          hasData: true,
          primaryValueText: isDetected ? '🔥 FLAME DETECTED' : 'CLEAR (No Flame)',
          secondaryValueText: flame.raw !== null ? `Raw DO: ${flame.raw} · Status: ${flame.status || (isDetected ? 'FIRE_DETECTED' : 'SAFE')}` : null,
          timestamp: rtdb.telemetry?.timestamp ?? rtdb.data?.timestamp ?? null,
          lastUpdatedText: formatRelativeTime(rtdb.telemetry?.timestamp ?? rtdb.data?.timestamp ?? 0),
          statusNotice: isDetected ? 'CRITICAL: Fire detected! Local buzzer activated and emergency alert triggered.' : null
        };
      }
      // Real state: Sensor not currently transmitting data
      return {
        status: 'NOT_CONNECTED',
        hasData: false,
        primaryValueText: 'No readings available',
        timestamp: null,
        lastUpdatedText: '—'
      };
    }
  },
  {
    id: 'ir_1',
    name: 'IR Sensor 1',
    type: 'Occupancy / People Detection (Entry Beam)',
    category: 'occupancy',
    deviceId: 'SAFEHUB_ESP32_01',
    gpioPin: 'GPIO 33 (Active-LOW Digital)',
    unit: 'Optical Beam Trigger',
    description:
      'Active infrared beam sensor positioned at the outer threshold of the shelter portal. Triggers sequence 1 of the directional transit state machine.',
    icon: Users,
    resolveReading: (rtdb) => {
      const ir = rtdb.telemetry?.irSensor1;
      if (ir && ir.connected) {
        return {
          status: rtdb.status,
          hasData: true,
          primaryValueText: ir.detected ? 'BEAM BROKEN (Transit)' : 'BEAM CLEAR',
          secondaryValueText: ir.raw !== null ? `Raw: ${ir.raw} (active-LOW: 0=triggered)` : null,
          timestamp: rtdb.telemetry?.timestamp ?? rtdb.data?.timestamp ?? null,
          lastUpdatedText: formatRelativeTime(rtdb.telemetry?.timestamp ?? rtdb.data?.timestamp ?? 0)
        };
      }
      // Real state: Sensor not currently transmitting data
      return {
        status: 'NOT_CONNECTED',
        hasData: false,
        primaryValueText: 'No readings available',
        timestamp: null,
        lastUpdatedText: '—'
      };
    }
  },
  {
    id: 'ir_2',
    name: 'IR Sensor 2',
    type: 'Occupancy / People Detection (Exit Beam)',
    category: 'occupancy',
    deviceId: 'SAFEHUB_ESP32_01',
    gpioPin: 'GPIO 27 (Active-LOW Digital)',
    unit: 'Optical Beam Trigger',
    description:
      'Active infrared beam sensor positioned at the inner threshold of the shelter portal. Sequenced with IR Sensor 1 to verify direction of motion and track live shelter occupancy.',
    icon: Users,
    resolveReading: (rtdb) => {
      const ir = rtdb.telemetry?.irSensor2;
      if (ir && ir.connected) {
        return {
          status: rtdb.status,
          hasData: true,
          primaryValueText: ir.detected ? 'BEAM BROKEN (Transit)' : 'BEAM CLEAR',
          secondaryValueText: ir.raw !== null ? `Raw: ${ir.raw} (active-LOW: 0=triggered)` : null,
          timestamp: rtdb.telemetry?.timestamp ?? rtdb.data?.timestamp ?? null,
          lastUpdatedText: formatRelativeTime(rtdb.telemetry?.timestamp ?? rtdb.data?.timestamp ?? 0)
        };
      }
      // Real state: Sensor not currently transmitting data
      return {
        status: 'NOT_CONNECTED',
        hasData: false,
        primaryValueText: 'No readings available',
        timestamp: null,
        lastUpdatedText: '—'
      };
    }
  }
];

export const SensorsPage: React.FC = () => {
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [targetDeviceId] = useState<string>('SAFEHUB_ESP32_01');
  const [realtimeSensor, setRealtimeSensor] = useState<SensorListenerState>({
    data: null,
    telemetry: null,
    rawPayload: null,
    status: 'CONNECTING',
    lastUpdatedText: 'Connecting to Firebase Realtime Database...',
    secondsSinceLastUpdate: null,
    errorMessage: null,
    isLoading: true
  });
  const [manualRefreshKey, setManualRefreshKey] = useState<number>(0);

  // Real-time Firebase Database listener for physical ESP32
  useEffect(() => {
    const unsubscribe = subscribeEsp32RealtimeSensors(targetDeviceId, (state) => {
      setRealtimeSensor(state);
    });

    // 1-second live ticker to keep relative time and 30-second stale boundary accurate
    const ticker = setInterval(() => {
      setRealtimeSensor((prev) => {
        const ts = prev.telemetry?.timestamp || prev.data?.timestamp;
        if (!ts) return prev;
        const ageMs = Date.now() - ts;
        const secondsAgo = Math.floor(ageMs / 1000);
        const isLive = ageMs <= 30000;
        const newStatus = isLive ? 'ONLINE' : 'OFFLINE';
        return {
          ...prev,
          status: newStatus,
          lastUpdatedText: formatRelativeTime(ts),
          secondsSinceLastUpdate: secondsAgo
        };
      });
    }, 1000);

    return () => {
      unsubscribe();
      clearInterval(ticker);
    };
  }, [targetDeviceId, manualRefreshKey]);

  // Compute live readings for each registered sensor
  const evaluatedSensors = SENSOR_REGISTRY.map((sensor) => {
    const reading = sensor.resolveReading(realtimeSensor);
    return {
      ...sensor,
      reading
    };
  });

  const onlineSensorsCount = evaluatedSensors.filter((s) => s.reading.status === 'ONLINE').length;
  const offlineSensorsCount = evaluatedSensors.filter((s) => s.reading.status === 'OFFLINE').length;
  const notConnectedCount = evaluatedSensors.filter(
    (s) => s.reading.status === 'NOT_CONNECTED' || s.reading.status === 'AWAITING_DATA'
  ).length;

  const filteredSensors = evaluatedSensors.filter((s) => {
    if (filterCategory === 'all') return true;
    if (filterCategory === 'active') return s.reading.status === 'ONLINE';
    if (filterCategory === 'not_connected') return s.reading.status === 'NOT_CONNECTED' || s.reading.status === 'AWAITING_DATA';
    return s.category === filterCategory;
  });

  const renderStatusBadge = (status: SensorCardStatus) => {
    switch (status) {
      case 'ONLINE':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-bold flex items-center gap-1.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 shadow-sm shadow-emerald-950">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            ONLINE (LIVE)
          </span>
        );
      case 'OFFLINE':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 bg-amber-500/10 text-amber-400 border border-amber-500/30">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            OFFLINE (STALE)
          </span>
        );
      case 'CONNECTING':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1.5 bg-blue-500/10 text-blue-400 border border-blue-500/30">
            <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping" />
            CONNECTING
          </span>
        );
      case 'ERROR':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-bold flex items-center gap-1.5 bg-rose-500/10 text-rose-400 border border-rose-500/30">
            <XCircle className="w-3.5 h-3.5 text-rose-400" />
            ERROR
          </span>
        );
      case 'AWAITING_DATA':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1.5 bg-slate-800 text-slate-400 border border-slate-700">
            <span className="w-2 h-2 rounded-full bg-slate-500" />
            AWAITING DATA
          </span>
        );
      case 'NOT_CONNECTED':
      default:
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1.5 bg-slate-800/90 text-slate-400 border border-slate-700/60">
            <span className="w-2 h-2 rounded-full bg-slate-500" />
            NOT CONNECTED
          </span>
        );
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header Section */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-safe-border pb-6">
        <div className="flex items-center gap-3.5">
          <div className="p-2.5 rounded-xl bg-cyan-950/60 border border-cyan-800/60 text-cyan-400">
            <Activity className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold text-white tracking-tight">Physical Hardware Sensors</h1>
              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-cyan-950 text-cyan-300 border border-cyan-800 uppercase">
                Real IoT Telemetry
              </span>
            </div>
            <p className="text-sm text-gray-400 mt-0.5">
              Live hardware telemetry registry directly wired to physical ESP32 edge controller via Firebase Realtime Database
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setManualRefreshKey((k) => k + 1)}
            className="flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl bg-safe-card text-gray-300 border border-safe-border hover:border-gray-600 hover:text-white transition"
            title="Re-synchronize Firebase stream"
          >
            <RefreshCw className="w-4 h-4 text-cyan-400" />
            <span>Re-sync Stream</span>
          </button>
        </div>
      </div>

      {/* Controller Diagnostics Ribbon */}
      <div className="p-4 rounded-2xl bg-safe-card border border-safe-border text-xs">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-4 h-4 text-cyan-400 flex-shrink-0" />
            <div>
              <span className="text-gray-400 block text-[11px]">Edge Controller</span>
              <span className="font-mono text-white font-semibold">{targetDeviceId}</span>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <Radio className="w-4 h-4 text-emerald-400 flex-shrink-0" />
            <div>
              <span className="text-gray-400 block text-[11px]">RTDB Stream Path</span>
              <span className="font-mono text-cyan-300 font-semibold truncate block max-w-[170px]">
                sensorData/{targetDeviceId}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-indigo-400 flex-shrink-0" />
            <div>
              <span className="text-gray-400 block text-[11px]">Configured Sensors</span>
              <span className="font-mono text-white font-semibold">
                {SENSOR_REGISTRY.length} Sensors ({onlineSensorsCount} Live / {offlineSensorsCount} Stale / {notConnectedCount} Awaiting)
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <Clock className="w-4 h-4 text-amber-400 flex-shrink-0" />
            <div>
              <span className="text-gray-400 block text-[11px]">Stream Freshness</span>
              <span className="font-mono text-slate-200 font-semibold truncate block">
                {realtimeSensor.data?.timestamp
                  ? `${formatSensorTimestamp(realtimeSensor.data.timestamp)} (${realtimeSensor.lastUpdatedText})`
                  : realtimeSensor.lastUpdatedText}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-safe-card border border-safe-border text-xs">
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-gray-400" />
          <span className="font-semibold text-gray-300 uppercase tracking-wider text-[11px]">Filter Sensors:</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all', label: `All Sensors (${SENSOR_REGISTRY.length})` },
            { id: 'active', label: `Active (${onlineSensorsCount})` },
            { id: 'not_connected', label: `Awaiting Data (${notConnectedCount})` },
            { id: 'environmental', label: 'Environmental' },
            { id: 'safety', label: 'Safety & Flame' },
            { id: 'occupancy', label: 'Occupancy' }
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilterCategory(tab.id)}
              className={`px-3 py-1.5 rounded-lg font-medium transition ${
                filterCategory === tab.id
                  ? 'bg-cyan-600 text-white font-semibold shadow-sm'
                  : 'text-gray-400 hover:text-white hover:bg-safe-dark'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Sensor Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {filteredSensors.map((sensor) => {
          const Icon = sensor.icon;
          const { reading } = sensor;

          return (
            <div
              key={sensor.id}
              className={`rounded-2xl p-6 text-slate-100 flex flex-col justify-between transition border ${
                reading.status === 'ONLINE'
                  ? 'bg-safe-card border-emerald-500/50 shadow-lg shadow-emerald-950/20'
                  : reading.status === 'OFFLINE'
                  ? 'bg-safe-card border-amber-500/40'
                  : reading.status === 'ERROR'
                  ? 'bg-safe-card border-rose-500/50'
                  : 'bg-safe-card border-safe-border'
              }`}
            >
              <div className="space-y-4">
                {/* Card Top: Icon, Name, Category & Status Badge */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className={`p-2.5 rounded-xl border ${
                        reading.status === 'ONLINE'
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                          : reading.status === 'OFFLINE'
                          ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-bold text-base text-white flex items-center gap-2">
                        {sensor.name}
                      </h3>
                      <span className="text-[11px] font-mono text-cyan-400 uppercase tracking-wide">
                        {sensor.type}
                      </span>
                    </div>
                  </div>

                  {renderStatusBadge(reading.status)}
                </div>

                {/* Hardware Connection Context */}
                <div className="bg-slate-950/60 rounded-xl p-3 border border-slate-800/80 space-y-1.5 text-xs font-mono">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Connected Device:</span>
                    <span className={sensor.deviceId ? 'text-cyan-300 font-semibold' : 'text-slate-500'}>
                      {sensor.deviceId || 'Not connected'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Pin Assignment:</span>
                    <span className="text-slate-300">{sensor.gpioPin || 'Unassigned'}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Measurement Unit:</span>
                    <span className="text-amber-300 font-semibold">{sensor.unit}</span>
                  </div>
                </div>

                {/* Actual Sensor Reading Block */}
                <div className="space-y-2">
                  <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                    Latest Actual Reading:
                  </span>

                  {reading.hasData ? (
                    reading.temperature != null || reading.humidity != null ? (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-3 bg-slate-950/80 border border-slate-800 rounded-xl text-center">
                        <span className="text-[10px] text-slate-400 uppercase font-mono block">Temperature</span>
                        <div className="text-2xl font-bold font-mono text-white mt-0.5">
                          {reading.temperature != null ? `${reading.temperature.toFixed(1)}°C` : reading.primaryValueText}
                        </div>
                        {reading.temperature != null && (
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                            {((reading.temperature * 9) / 5 + 32).toFixed(1)}°F
                          </div>
                        )}
                      </div>

                      <div className="p-3 bg-slate-950/80 border border-slate-800 rounded-xl text-center">
                        <span className="text-[10px] text-slate-400 uppercase font-mono block">Humidity</span>
                        <div className="text-2xl font-bold font-mono text-cyan-300 mt-0.5">
                          {reading.humidity != null ? `${reading.humidity.toFixed(1)}%` : reading.secondaryValueText || '—'}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          Relative Humidity
                        </div>
                      </div>
                    </div>
                    ) : (
                    <div className="space-y-2">
                      {/* Non-temp sensors: show primaryValueText prominently */}
                      <div className={`p-4 rounded-xl border text-center font-mono font-bold text-sm ${
                        reading.primaryValueText.includes('FLAME') || reading.primaryValueText.includes('🔥')
                          ? 'bg-red-950/50 border-red-500/50 text-red-300'
                          : reading.primaryValueText.includes('BROKEN')
                          ? 'bg-amber-950/40 border-amber-500/40 text-amber-300'
                          : 'bg-emerald-950/30 border-emerald-700/40 text-emerald-300'
                      }`}>
                        {reading.primaryValueText}
                      </div>
                      {reading.secondaryValueText && (
                        <div className="text-[11px] text-slate-400 font-mono text-center">
                          {reading.secondaryValueText}
                        </div>
                      )}
                    </div>
                    )
                  ) : (
                    <div className="p-4 rounded-xl bg-slate-950/50 border border-dashed border-slate-800 text-center space-y-1">
                      <div className="text-slate-300 font-semibold text-sm flex items-center justify-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-500/70" />
                        <span>No readings available</span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Physical hardware is not currently transmitting telemetry to Firebase
                      </p>
                    </div>
                  )}
                </div>

                {/* Stale or Error Notice */}
                {reading.statusNotice && (
                  <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-900/60 text-amber-300 text-[11px] flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0" />
                    <span>{reading.statusNotice}</span>
                  </div>
                )}

                {/* Description */}
                <div className="text-xs text-slate-400 leading-relaxed border-t border-slate-800/80 pt-3">
                  {sensor.description}
                </div>
              </div>

              {/* Card Footer: Last Updated Timestamp */}
              <div className="border-t border-slate-800/80 pt-3 mt-4 flex items-center justify-between text-xs font-mono">
                <span className="text-slate-500 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-400" /> Last Updated:
                </span>
                <span className={reading.hasData ? 'text-slate-200 font-semibold' : 'text-slate-600'}>
                  {reading.timestamp ? (
                    <>
                      {formatSensorTimestamp(reading.timestamp)}{' '}
                      <span className="text-[10px] text-slate-400">({reading.lastUpdatedText})</span>
                    </>
                  ) : (
                    '—'
                  )}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Expandable Technical Integration Card */}
      <div className="p-6 rounded-2xl bg-slate-950/70 border border-slate-800 text-xs space-y-3">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-cyan-400" />
          <h4 className="font-bold text-white text-sm">Future Sensor Hardware Integration Architecture</h4>
        </div>
        <p className="text-slate-400 leading-relaxed">
          SAFEHUB's telemetry layer is pre-structured to auto-detect incoming readings for all five physical sensors.
          When you flash and wire the remaining components (DHT22 on GPIO 21, Flame Sensor on GPIO 34, IR Entry on GPIO 32, and IR Exit on GPIO 33),
          publish their readings to the Realtime Database path <code className="text-cyan-300 bg-slate-900 px-1 py-0.5 rounded">sensorData/SAFEHUB_ESP32_01</code>.
          The dashboard will immediately switch their status from <span className="text-slate-400 font-semibold">NOT CONNECTED</span> to <span className="text-emerald-400 font-semibold">ONLINE (LIVE)</span> with zero code alterations.
        </p>
      </div>
    </div>
  );
};
