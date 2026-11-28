import React, { useState } from 'react';
import {
  Waves,
  Users,
  AlertTriangle,
  Radio,
  Activity,
  CheckCircle2,
  Send,
  Zap,
  ArrowRight,
  ArrowLeft,
  RefreshCw,
  Power,
  Thermometer,
  Droplets,
  Flame,
  Volume2,
  Mic,
  Signal,
  BellOff
} from 'lucide-react';
import {
  recordFloodTelemetry,
  updateShelterOccupancy,
  createAlert,
  createIncidentReport,
  recordFlameEvent,
  recordDht22Reading
} from '../services/db';
import type { Shelter } from '../types';

interface HardwareSimulatorProps {
  shelters: Shelter[];
  onTriggerEvent?: () => void;
}

export const HardwareSimulator: React.FC<HardwareSimulatorProps> = ({ shelters, onTriggerEvent }) => {
  const [selectedShelterId, setSelectedShelterId] = useState<string>(shelters[0]?.id || 'shelter_central_high');
  const [waterLevel, setWaterLevel] = useState<number>(25);
  const [rateOfRise, setRateOfRise] = useState<number>(2.0);
  const [isDeviceOnline, setIsDeviceOnline] = useState<boolean>(true);
  const [lastEventMsg, setLastEventMsg] = useState<string>('');
  const [irSequence, setIrSequence] = useState<string>('IDLE');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // New hardware sensors simulation state
  const [simTemp, setSimTemp] = useState<number>(29.4);
  const [simHumidity, setSimHumidity] = useState<number>(74);
  const [simFlame, setSimFlame] = useState<boolean>(false);
  const [simGsmPhone, setSimGsmPhone] = useState<string>('+919845012345');
  const [leoQueryText, setLeoQueryText] = useState<string>('What is the current shelter occupancy and temperature?');
  const [leoReplyText, setLeoReplyText] = useState<string>('');
  const [leoLoading, setLeoLoading] = useState<boolean>(false);

  const selectedShelter = shelters.find(s => s.id === selectedShelterId) || shelters[0];

  // 1. Submit flood telemetry
  const handleTransmitFloodData = async () => {
    setIsSubmitting(true);
    try {
      const areaName = selectedShelter ? selectedShelter.name + ' Perimeter' : 'South Basin River Bank';
      const event = await recordFloodTelemetry(
        'DEV-SIMULATED-ESP32',
        waterLevel,
        rateOfRise,
        areaName,
        true
      );
      setLastEventMsg(`[FLOOD] Transmitted ${waterLevel} cm (+${rateOfRise} cm/10min) -> Severity: ${event.severity}`);
      if (onTriggerEvent) onTriggerEvent();
    } catch (err: any) {
      setLastEventMsg('Error: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // 2. Dual IR Sensor Directional Counter
  const handleSimulateIrEntry = async () => {
    if (!selectedShelter) return;
    setIrSequence('IR1 (OUTER) TRIGGERED...');
    setTimeout(async () => {
      setIrSequence('IR2 (INNER) TRIGGERED -> ENTRY (+1)');
      const nextCount = selectedShelter.currentOccupancy + 1;
      await updateShelterOccupancy(selectedShelter.id, nextCount, 'ESP32_IR_SIMULATOR');

      // Also notify backend hardware endpoint
      fetch('/api/hardware/occupancy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Key': 'safehub-simulated-dev-key' },
        body: JSON.stringify({
          deviceId: 'DEV-SIMULATED-ESP32',
          shelterId: selectedShelter.id,
          direction: 'entry',
          countDelta: 1,
          ir1Triggered: true,
          ir2Triggered: true,
          simulated: true
        })
      }).catch(() => {});

      setLastEventMsg(`[IR GATE] Entry (+1) confirmed -> ${selectedShelter.name} Occupancy: ${nextCount}/${selectedShelter.capacity}`);
      if (onTriggerEvent) onTriggerEvent();
      setTimeout(() => setIrSequence('IDLE'), 1200);
    }, 400);
  };

  const handleSimulateIrExit = async () => {
    if (!selectedShelter) return;
    setIrSequence('IR2 (INNER) TRIGGERED...');
    setTimeout(async () => {
      setIrSequence('IR1 (OUTER) TRIGGERED -> EXIT (-1)');
      const nextCount = Math.max(0, selectedShelter.currentOccupancy - 1);
      await updateShelterOccupancy(selectedShelter.id, nextCount, 'ESP32_IR_SIMULATOR');

      fetch('/api/hardware/occupancy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Key': 'safehub-simulated-dev-key' },
        body: JSON.stringify({
          deviceId: 'DEV-SIMULATED-ESP32',
          shelterId: selectedShelter.id,
          direction: 'exit',
          countDelta: -1,
          ir1Triggered: true,
          ir2Triggered: true,
          simulated: true
        })
      }).catch(() => {});

      setLastEventMsg(`[IR GATE] Exit (-1) confirmed -> ${selectedShelter.name} Occupancy: ${nextCount}/${selectedShelter.capacity}`);
      if (onTriggerEvent) onTriggerEvent();
      setTimeout(() => setIrSequence('IDLE'), 1200);
    }, 400);
  };

  // 3. DHT22 Simulation
  const handleTransmitDht = async () => {
    if (!selectedShelter) return;
    setIsSubmitting(true);
    try {
      await recordDht22Reading('DEV-SIMULATED-ESP32', selectedShelter.id, simTemp, simHumidity);

      // Transmit to backend hardware endpoint
      await fetch('/api/hardware/dht22', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Key': 'safehub-simulated-dev-key' },
        body: JSON.stringify({
          deviceId: 'DEV-SIMULATED-ESP32',
          shelterId: selectedShelter.id,
          tempC: simTemp,
          humidity: simHumidity,
          simulated: true
        })
      });

      setLastEventMsg(`[DHT22] Transmitted ${simTemp.toFixed(1)}°C, ${simHumidity}% RH for ${selectedShelter.name}`);
      if (onTriggerEvent) onTriggerEvent();
    } catch (err: any) {
      setLastEventMsg('DHT22 Error: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // 4. Optical Flame Sensor Simulation
  const handleTriggerFlame = async (active: boolean) => {
    if (!selectedShelter) return;
    setSimFlame(active);
    setIsSubmitting(true);
    try {
      if (active) {
        await recordFlameEvent(
          'DEV-SIMULATED-ESP32',
          selectedShelter.id,
          850,
          selectedShelter.name,
          selectedShelter.coordinates,
          true
        );
      }

      await fetch('/api/hardware/flame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Key': 'safehub-simulated-dev-key' },
        body: JSON.stringify({
          deviceId: 'DEV-SIMULATED-ESP32',
          shelterId: selectedShelter.id,
          flameDetected: active,
          rawAnalog: active ? 850 : 3950,
          locationName: selectedShelter.name,
          coordinates: selectedShelter.coordinates,
          simulated: true
        })
      });

      setLastEventMsg(active
        ? `🔥 [FLAME TRIGGERED] Fire alarm sounding! Critical alert broadcast & Telegram notified.`
        : `[FLAME CLEARED] Fire alarm reset on node.`
      );
      if (onTriggerEvent) onTriggerEvent();
    } catch (err: any) {
      setLastEventMsg('Flame Error: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // 5. GSM SMS Simulation
  const handleTransmitGsmSms = async () => {
    if (!selectedShelter) return;
    setIsSubmitting(true);
    try {
      await fetch('/api/hardware/gsm/sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Key': 'safehub-simulated-dev-key' },
        body: JSON.stringify({
          deviceId: 'DEV-SIMULATED-ESP32',
          shelterId: selectedShelter.id,
          recipientPhone: simGsmPhone,
          message: `SAFEHUB TEST ALERT: Shelter ${selectedShelter.name} reports all systems operational.`,
          eventType: 'diagnostic_test',
          simulated: true
        })
      });
      setLastEventMsg(`[GSM SIM800L] Dispatched test SMS to ${simGsmPhone}`);
      if (onTriggerEvent) onTriggerEvent();
    } catch (err: any) {
      setLastEventMsg('GSM Error: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // 6. LEO Voice Assistant PTT Trigger
  const handleTriggerLeoVoice = async () => {
    if (!leoQueryText.trim()) return;
    setLeoLoading(true);
    try {
      const res = await fetch('/api/hardware/leo/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Key': 'safehub-simulated-dev-key' },
        body: JSON.stringify({
          deviceId: 'DEV-SIMULATED-ESP32',
          shelterId: selectedShelter.id,
          transcribedText: leoQueryText,
          contextType: 'shelter_status'
        })
      });
      const data = await res.json();
      if (data.ok) {
        setLeoReplyText(data.reply);
        setLastEventMsg(`[LEO VOICE] Replied: "${data.reply}"`);
      }
      if (onTriggerEvent) onTriggerEvent();
    } catch (err: any) {
      setLastEventMsg('LEO Error: ' + err.message);
    } finally {
      setLeoLoading(false);
    }
  };

  // 7. Physical SOS Button
  const handlePhysicalSos = async () => {
    if (!selectedShelter) return;
    await createAlert({
      category: 'sos',
      severity: 'Critical',
      title: `PHYSICAL HARDWARE SOS BUTTON PRESSED`,
      description: `Emergency button pressed directly at physical IoT kiosk inside ${selectedShelter.name}. Immediate rescue verification requested.`,
      affectedArea: selectedShelter.name,
      relatedShelterId: selectedShelter.id,
      recipients: ['rescue_team', 'all']
    });

    await fetch('/api/hardware/sos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Key': 'safehub-simulated-dev-key' },
      body: JSON.stringify({
        deviceId: 'DEV-SIMULATED-ESP32',
        shelterId: selectedShelter.id,
        locationName: selectedShelter.name,
        coordinates: selectedShelter.coordinates,
        simulated: true
      })
    }).catch(() => {});

    setLastEventMsg(`[SOS] EMERGENCY: Physical button depressed at ${selectedShelter.name}`);
    if (onTriggerEvent) onTriggerEvent();
  };

  return (
    <div className="bg-slate-900 border border-amber-500/40 rounded-xl p-5 shadow-2xl relative overflow-hidden space-y-5">
      {/* Simulation Banner Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-amber-500/10 text-amber-400 rounded-lg border border-amber-500/30">
            <Radio className="w-5 h-5 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-slate-100 text-lg">ESP32 Hardware Test Harness & Simulator</h3>
              <span className="px-2 py-0.5 text-xs font-black uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded">
                ALL COMPONENTS ACTIVE
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Live simulation laboratory for DHT22, Optical Flame, Dual-IR, GSM 800, Alarm Buzzer, and LEO Voice
            </p>
          </div>
        </div>

        <button
          onClick={() => setIsDeviceOnline(!isDeviceOnline)}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
            isDeviceOnline
              ? 'bg-emerald-950/40 text-emerald-400 border-emerald-500/40'
              : 'bg-red-950/40 text-red-400 border-red-500/40'
          }`}
        >
          <Power className="w-3.5 h-3.5" />
          Device: {isDeviceOnline ? 'ONLINE' : 'OFFLINE'}
        </button>
      </div>

      {/* Target Shelter Selector */}
      <div className="bg-slate-950/60 p-3 rounded-lg border border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <label className="text-xs font-medium text-slate-400">Target Shelter Node:</label>
        <select
          value={selectedShelterId}
          onChange={(e) => setSelectedShelterId(e.target.value)}
          className="bg-slate-900 border border-slate-700 text-slate-200 text-sm rounded-lg px-3 py-1.5 focus:outline-none focus:border-blue-500"
        >
          {shelters.map(s => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.currentOccupancy}/{s.capacity} - {s.status.toUpperCase()})
            </option>
          ))}
        </select>
      </div>

      {/* Hardware Modules Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {/* Module 1: DHT22 Environment */}
        <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-sky-400">
              <Thermometer className="w-4 h-4" /> DHT22 Temp & Humidity
            </span>
            <span className="text-[10px] px-1.5 py-0.5 bg-sky-950 text-sky-300 rounded border border-sky-800">GPIO 4</span>
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-400 mb-1">
              <span>Temperature:</span>
              <span className="font-mono text-white font-bold">{simTemp.toFixed(1)}°C</span>
            </div>
            <input
              type="range"
              min="15"
              max="50"
              step="0.5"
              value={simTemp}
              onChange={(e) => setSimTemp(Number(e.target.value))}
              className="w-full accent-sky-500 bg-slate-800 h-1.5 rounded cursor-pointer"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-400 mb-1">
              <span>Humidity:</span>
              <span className="font-mono text-white font-bold">{simHumidity}%</span>
            </div>
            <input
              type="range"
              min="20"
              max="100"
              value={simHumidity}
              onChange={(e) => setSimHumidity(Number(e.target.value))}
              className="w-full accent-cyan-500 bg-slate-800 h-1.5 rounded cursor-pointer"
            />
          </div>

          <button
            onClick={handleTransmitDht}
            disabled={!isDeviceOnline || isSubmitting}
            className="w-full py-2 bg-sky-600/30 hover:bg-sky-600/40 text-sky-200 border border-sky-500/40 text-xs font-bold rounded-lg transition"
          >
            Transmit DHT22 Telemetry
          </button>
        </div>

        {/* Module 2: Optical Flame Sensor */}
        <div className={`bg-slate-950/70 border rounded-lg p-4 space-y-3 transition ${simFlame ? 'border-red-500 bg-red-950/30' : 'border-slate-800'}`}>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-red-400">
              <Flame className="w-4 h-4" /> Optical Flame Sensor
            </span>
            <span className="text-[10px] px-1.5 py-0.5 bg-red-950 text-red-300 rounded border border-red-800">GPIO 34/35</span>
          </div>

          <p className="text-xs text-slate-400">
            Triggers piercing local alarm buzzer on GPIO 13, critical fire event in Firebase, and emergency Telegram/SMS dispatch.
          </p>

          <div className="grid grid-cols-2 gap-2 pt-2">
            <button
              onClick={() => handleTriggerFlame(true)}
              disabled={!isDeviceOnline || isSubmitting}
              className="py-2.5 bg-red-600 hover:bg-red-500 text-white font-extrabold text-xs rounded-lg transition flex items-center justify-center gap-1 shadow-lg shadow-red-950/50"
            >
              <Flame className="w-3.5 h-3.5" /> Trigger Fire
            </button>
            <button
              onClick={() => handleTriggerFlame(false)}
              disabled={!isDeviceOnline || isSubmitting}
              className="py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-lg transition"
            >
              Reset Flame
            </button>
          </div>
        </div>

        {/* Module 3: Dual-IR Occupancy Gate */}
        <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-indigo-400">
              <Users className="w-4 h-4" /> Dual-IR Directional Gate
            </span>
            <span className="text-[10px] px-1.5 py-0.5 bg-indigo-950 text-indigo-300 rounded border border-indigo-800">GPIO 33 & 27</span>
          </div>

          <div className="p-2 bg-slate-900 rounded border border-slate-800 text-center">
            <span className="text-[10px] text-slate-400 uppercase font-mono">Beam Sequence:</span>
            <div className="text-xs font-mono font-bold text-amber-300 mt-0.5">{irSequence}</div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={handleSimulateIrEntry}
              disabled={!isDeviceOnline}
              className="py-2 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold rounded flex items-center justify-center gap-1 transition"
            >
              <ArrowRight className="w-3.5 h-3.5" /> IR1→IR2 (+1)
            </button>
            <button
              onClick={handleSimulateIrExit}
              disabled={!isDeviceOnline}
              className="py-2 bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-300 text-xs font-bold rounded flex items-center justify-center gap-1 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> IR2→IR1 (-1)
            </button>
          </div>
        </div>

        {/* Module 4: GSM 800 Cellular */}
        <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
              <Radio className="w-4 h-4" /> GSM 800 Module (SMS)
            </span>
            <span className="text-[10px] px-1.5 py-0.5 bg-emerald-950 text-emerald-300 rounded border border-emerald-800">UART2 (16/17)</span>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-slate-400">Recipient Cellular Number:</label>
            <input
              type="text"
              value={simGsmPhone}
              onChange={(e) => setSimGsmPhone(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1 text-xs text-white font-mono"
            />
          </div>

          <button
            onClick={handleTransmitGsmSms}
            disabled={!isDeviceOnline || isSubmitting}
            className="w-full py-2 bg-emerald-600/30 hover:bg-emerald-600/40 text-emerald-200 border border-emerald-500/40 text-xs font-bold rounded-lg transition flex items-center justify-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5" /> Test Emergency SMS
          </button>
        </div>

        {/* Module 5: LEO Voice Assistant PTT */}
        <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-purple-400">
              <Mic className="w-4 h-4" /> LEO Voice Assistant (PTT)
            </span>
            <span className="text-[10px] px-1.5 py-0.5 bg-purple-950 text-purple-300 rounded border border-purple-800">Laptop AI Voice</span>
          </div>

          <div className="space-y-1">
            <input
              type="text"
              value={leoQueryText}
              onChange={(e) => setLeoQueryText(e.target.value)}
              placeholder="Spoken question to LEO..."
              className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1 text-xs text-white"
            />
          </div>

          <button
            onClick={handleTriggerLeoVoice}
            disabled={!isDeviceOnline || leoLoading}
            className="w-full py-2 bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold rounded-lg transition flex items-center justify-center gap-1.5"
          >
            <Mic className="w-3.5 h-3.5" />
            {leoLoading ? 'LEO THINKING...' : 'PRESS-TO-TALK (PTT)'}
          </button>

          {leoReplyText && (
            <div className="p-2 bg-purple-950/40 border border-purple-800/60 rounded text-[11px] text-purple-200">
              🔊 <strong>LEO:</strong> "{leoReplyText}"
            </div>
          )}
        </div>

        {/* Module 6: Physical SOS Button */}
        <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-red-400">
                <AlertTriangle className="w-4 h-4" /> Physical SOS Button
              </span>
              <span className="text-[10px] px-1.5 py-0.5 bg-red-950 text-red-300 rounded border border-red-800">GPIO 19</span>
            </div>
            <p className="text-[11px] text-slate-400">
              Physical button at entrance for non-smartphone evacuees.
            </p>
          </div>

          <button
            onClick={handlePhysicalSos}
            disabled={!isDeviceOnline}
            className="w-full py-3 bg-red-600 hover:bg-red-500 text-white font-extrabold text-xs tracking-wider rounded-lg shadow-lg shadow-red-950/60 active:scale-95 transition flex items-center justify-center gap-1.5 mt-3"
          >
            <AlertTriangle className="w-4 h-4" /> PRESS PHYSICAL SOS
          </button>
        </div>
      </div>

      {/* Simulator Event Console Feed */}
      {lastEventMsg && (
        <div className="p-3 bg-slate-950 border border-slate-800 rounded-lg font-mono text-xs text-emerald-400 flex items-center justify-between">
          <span>{lastEventMsg}</span>
          <span className="text-slate-500 text-[10px]">Just now</span>
        </div>
      )}
    </div>
  );
};
