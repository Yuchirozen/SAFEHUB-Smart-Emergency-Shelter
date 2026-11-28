// src/components/LeoVoiceAssistant.tsx
// Voice-First AI Assistant Interface for LEO (Localized Emergency Operations Assistant)

import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  RotateCcw,
  Square,
  Sparkles,
  Radio,
  Flame,
  Thermometer,
  Users,
  ShieldCheck,
  AlertTriangle,
  X,
  ChevronDown,
  Trash2,
  MessageSquare,
  Activity,
  CheckCircle,
  AlertOctagon,
  HelpCircle,
  RefreshCw,
  Info,
  Send
} from 'lucide-react';
import { voiceRecognition, runMicrophoneDiagnostic } from '../services/voiceRecognition';
import type {
  SpeechRecognitionState,
  VoiceRecognitionDetailedError,
  MicrophoneDiagnosticResult
} from '../services/voiceRecognition';
import { voiceSynthesis } from '../services/voiceSynthesis';
import type { SpeechSynthesisState, SpeakOptions } from '../services/voiceSynthesis';
import { leoBrain } from '../services/leoBrain';
import type { LeoConversationMessage } from '../services/leoBrain';
import type { Shelter, Alert } from '../types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  shelters?: Shelter[];
  alerts?: Alert[];
}

export const LeoVoiceAssistant: React.FC<Props> = ({
  isOpen,
  onClose,
  shelters = [],
  alerts = []
}) => {
  const [recognitionState, setRecognitionState] = useState<SpeechRecognitionState>('idle');
  const [synthesisState, setSynthesisState] = useState<SpeechSynthesisState>('idle');
  const [liveTranscript, setLiveTranscript] = useState<string>('');
  const [messages, setMessages] = useState<LeoConversationMessage[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [detailedError, setDetailedError] = useState<VoiceRecognitionDetailedError | null>(null);
  const [diagnosticResult, setDiagnosticResult] = useState<MicrophoneDiagnosticResult | null>(null);
  const [isDiagnosing, setIsDiagnosing] = useState<boolean>(false);
  const [isVoiceSupported, setIsVoiceSupported] = useState<boolean>(true);
  const [textInput, setTextInput] = useState<string>('');
  const [voiceProvider, setVoiceProvider] = useState<'ElevenLabs' | 'BrowserSpeechSynthesis'>('ElevenLabs');
  const [ollamaStatus, setOllamaStatus] = useState<{
    checked: boolean;
    connected: boolean;
    model: string;
    error?: string;
  }>({ checked: false, connected: false, model: 'qwen2.5:3b' });
  const [streamingReply, setStreamingReply] = useState<string>('');
  const [sensorFreshness, setSensorFreshness] = useState<string | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const checkOllama = async () => {
      try {
        const res = await fetch('/api/leo/ollama/status');
        const data = await res.json();
        if (!cancelled) {
          setOllamaStatus({
            checked: true,
            connected: Boolean(data.ok && data.connected && data.modelAvailable),
            model: data.model || 'qwen2.5:3b',
            error: data.error
          });
        }
      } catch (err: any) {
        if (!cancelled) {
          setOllamaStatus({
            checked: true,
            connected: false,
            model: 'qwen2.5:3b',
            error: err?.message || 'Backend unreachable'
          });
        }
      }
    };

    checkOllama();
    const timer = setInterval(checkOllama, 30000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isOpen]);

  useEffect(() => {
    setIsVoiceSupported(voiceRecognition.isSupported());

    // Wire speech recognition callbacks
    voiceRecognition.setCallbacks({
      onStart: () => {
        setDetailedError(null);
        setLiveTranscript('');
      },
      onResult: (text, isFinal) => {
        setLiveTranscript(text);
        if (isFinal && text.trim().length > 0) {
          handleUserUtterance(text);
        }
      },
      onError: (err) => {
        setDetailedError(err);
      },
      onStateChange: (state) => {
        setRecognitionState(state);
      }
    });

    // Wire speech synthesis callbacks
    voiceSynthesis.setCallbacks({
      onStateChange: (state) => {
        setSynthesisState(state);
        setVoiceProvider(voiceSynthesis.getActiveProvider());
      },
      onError: (err) => {
        console.warn('[LEO Synthesis]', err);
      }
    });

    // Initial messages from brain session memory
    setMessages(leoBrain.getHistory());

    return () => {
      voiceRecognition.abort();
      voiceSynthesis.stop();
    };
  }, []);

  // Auto-scroll transcript to bottom
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveTranscript]);

  const handleUserUtterance = async (queryText: string) => {
    voiceRecognition.stopListening();
    setIsProcessing(true);
    setStreamingReply('');
    setDetailedError(null);

    try {
      const answerPromise = leoBrain.generateAnswerStreamed(queryText, shelters, alerts, {
        onToken: (partial) => {
          setStreamingReply(partial);
        },
        onMeta: (meta) => {
          if (meta.sensorFreshness) {
            setSensorFreshness(meta.sensorFreshness);
          }
        }
      });
      // Immediately render the user's submitted message in the transcript feed
      setMessages(leoBrain.getHistory());

      const answer = await answerPromise;
      setStreamingReply('');
      setMessages(leoBrain.getHistory());
      setLiveTranscript('');
      setIsProcessing(false);

      // Fire ElevenLabs TTS asynchronously so audio generation/playback never blocks the text response or UI
      void voiceSynthesis
        .speak(answer, { priority: 'normal' })
        .then(() => {
          setVoiceProvider(voiceSynthesis.getActiveProvider());
        })
        .catch((ttsErr) => {
          console.warn('[LEO Voice] Background TTS error:', ttsErr);
        });
    } catch (err: any) {
      setStreamingReply('');
      setIsProcessing(false);
      setDetailedError({
        errorCode: 'ai-processing-error',
        message: err.message || 'Could not process voice request.',
        category: 'other',
        browserInfo: {
          browserName: navigator.userAgent.includes('Chrome') ? 'Google Chrome' : 'Browser',
          browserVersion: '',
          userAgent: navigator.userAgent,
          isOnline: navigator.onLine
        },
        recognitionState: 'idle',
        troubleshootingTip: 'Verify local backend is running on port 5001 or check console logs.'
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (textInput.trim() && !isProcessing) {
      handleUserUtterance(textInput.trim());
      setTextInput('');
    }
  };

  const handleRunDiagnostic = async () => {
    setIsDiagnosing(true);
    try {
      const res = await runMicrophoneDiagnostic();
      setDiagnosticResult(res);
    } catch (err: any) {
      setDiagnosticResult({
        ok: false,
        permissionState: 'denied',
        deviceLabel: 'Error running diagnostic',
        audioTrackActive: false,
        trackEnabled: false,
        trackMuted: false,
        trackReadyState: 'error',
        peakVolumeDetected: 0,
        soundDetected: false,
        error: err.message || 'Unknown diagnostic error',
        summary: 'Failed to access audio hardware.'
      });
    } finally {
      setIsDiagnosing(false);
    }
  };

  const toggleListening = async () => {
    if (recognitionState === 'listening') {
      voiceRecognition.stopListening();
    } else {
      // If Leo is currently speaking, stop speech first before listening
      voiceSynthesis.stop();
      const started = await voiceRecognition.startListening();
      if (!started && !voiceRecognition.isSupported()) {
        setDetailedError({
          errorCode: 'unsupported',
          message: 'Speech recognition is not supported in this browser.',
          category: 'unsupported',
          browserInfo: {
            browserName: 'Unsupported Browser',
            browserVersion: '',
            userAgent: navigator.userAgent,
            isOnline: navigator.onLine
          },
          recognitionState: 'idle',
          troubleshootingTip: 'Please use Google Chrome, Microsoft Edge, or another Chromium browser with SpeechRecognition support.'
        });
      }
    }
  };

  const handleStopSpeaking = () => {
    voiceSynthesis.stop();
  };

  const handleRepeatLast = () => {
    voiceSynthesis.repeatLast();
  };

  const handleClearHistory = () => {
    leoBrain.clearHistory();
    setMessages([]);
    setLiveTranscript('');
    voiceSynthesis.stop();
  };

  if (!isOpen) return null;

  const isSpeaking = synthesisState === 'speaking';
  const isListening = recognitionState === 'listening';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-fade-in">
      <div className="relative w-full max-w-xl bg-safe-card border-2 border-purple-500/60 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Top Header Bar */}
        <div className="px-6 py-4 border-b border-safe-border bg-gradient-to-r from-purple-950/80 via-safe-card to-safe-card flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="relative">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center text-white shadow-lg shadow-purple-500/30">
                <Radio className="w-5 h-5 animate-pulse" />
              </div>
              {(isListening || isSpeaking) && (
                <span className="absolute -top-1 -right-1 flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-purple-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-purple-500"></span>
                </span>
              )}
            </div>

            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-extrabold text-white tracking-wide">LEO VOICE ASSISTANT</h2>
                <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-widest bg-purple-900/80 text-purple-200 border border-purple-700">
                  ESP32 GRID AI
                </span>
                {ollamaStatus.checked && (
                  <span
                    title={ollamaStatus.error || `Local Ollama (${ollamaStatus.model})`}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold tracking-wide border flex items-center gap-1 ${
                      ollamaStatus.connected
                        ? 'bg-emerald-950/80 text-emerald-300 border-emerald-700/70'
                        : 'bg-red-950/80 text-red-300 border-red-700/70'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${ollamaStatus.connected ? 'bg-emerald-400' : 'bg-red-400'}`} />
                    {ollamaStatus.connected ? `Ollama: ${ollamaStatus.model}` : 'Ollama Offline (Fallback)'}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-gray-400">Localized Emergency Operations • Local Ollama AI • ElevenLabs Voice • Firebase Telemetry</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleRunDiagnostic}
              title="Run independent microphone hardware diagnostic"
              disabled={isDiagnosing}
              className="p-2 text-gray-400 hover:text-purple-300 hover:bg-safe-dark rounded-xl transition flex items-center gap-1"
            >
              <Activity className={`w-4 h-4 ${isDiagnosing ? 'animate-spin text-purple-400' : ''}`} />
            </button>
            <button
              onClick={handleClearHistory}
              title="Clear active conversation"
              className="p-2 text-gray-400 hover:text-white hover:bg-safe-dark rounded-xl transition"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              title="Close Leo Assistant"
              className="p-2 text-gray-400 hover:text-white hover:bg-safe-dark rounded-xl transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Center: Voice Visualizer & Main Action Button */}
        <div className="p-6 bg-gradient-to-b from-purple-950/20 to-transparent flex flex-col items-center justify-center border-b border-safe-border/70">
          {/* Microphone Status Indicator */}
          <div className="mb-4">
            {detailedError ? (
              <span className="px-3.5 py-1 rounded-full text-xs font-black bg-red-950 text-red-300 border border-red-700 flex items-center gap-1.5">
                <AlertOctagon className="w-3.5 h-3.5" />
                STATUS: ERROR (FALLBACK AVAILABLE)
              </span>
            ) : isListening ? (
              <span className="px-3.5 py-1 rounded-full text-xs font-black bg-red-950 text-red-300 border border-red-700 animate-pulse flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                STATUS: LISTENING (TAP AGAIN TO FINISH)
              </span>
            ) : (isProcessing || recognitionState === 'processing') ? (
              <span className="px-3.5 py-1 rounded-full text-xs font-black bg-purple-950 text-purple-300 border border-purple-700 flex items-center gap-1.5 animate-pulse">
                <Sparkles className="w-3.5 h-3.5 animate-spin" />
                {streamingReply ? 'STATUS: STREAMING FROM OLLAMA...' : 'STATUS: THINKING (LOCAL OLLAMA AI)...'}
              </span>
            ) : isSpeaking ? (
              <span className="px-3.5 py-1 rounded-full text-xs font-black bg-emerald-950 text-emerald-300 border border-emerald-700 flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 animate-bounce" />
                STATUS: SPEAKING ({voiceProvider === 'ElevenLabs' ? '11Labs' : 'BROWSER'})
              </span>
            ) : (
              <span className="px-3.5 py-1 rounded-full text-xs font-bold bg-safe-dark text-emerald-400 border border-emerald-800/60 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                STATUS: READY · Voice: {voiceProvider === 'ElevenLabs' ? '11Labs' : 'Browser'}
              </span>
            )}
          </div>

          {/* Central Microphone Pulse Button */}
          <div className="relative my-2">
            {/* Animated Ripple Waves when Listening */}
            {isListening && (
              <>
                <div className="absolute inset-0 rounded-full bg-red-500/20 animate-ping scale-150 pointer-events-none" />
                <div className="absolute inset-0 rounded-full bg-purple-500/30 animate-pulse scale-125 pointer-events-none" />
              </>
            )}

            {/* Animated Soundwave Rings when Speaking */}
            {isSpeaking && (
              <div className="absolute inset-0 rounded-full bg-emerald-500/20 animate-pulse scale-125 pointer-events-none" />
            )}

            <button
              onClick={toggleListening}
              className={`relative z-10 w-24 h-24 rounded-full flex items-center justify-center shadow-2xl transition-all duration-300 transform active:scale-95 ${
                isListening
                  ? 'bg-gradient-to-tr from-red-600 to-rose-500 text-white shadow-red-500/50 scale-105'
                  : isSpeaking
                  ? 'bg-gradient-to-tr from-emerald-600 to-teal-500 text-white shadow-emerald-500/50'
                  : 'bg-gradient-to-tr from-purple-600 to-indigo-600 text-white shadow-purple-500/40 hover:scale-105'
              }`}
            >
              {isListening ? (
                <Mic className="w-10 h-10 animate-pulse" />
              ) : (
                <Mic className="w-10 h-10" />
              )}
            </button>
          </div>

          {/* Live Recognized Speech Transcript Display */}
          <div className="mt-4 text-center max-w-md min-h-[32px] px-3">
            {liveTranscript ? (
              <p className="text-sm font-semibold text-purple-200 animate-pulse font-mono">
                "{liveTranscript}"
              </p>
            ) : (
              <p className="text-xs text-gray-500 italic">
                {isListening ? 'Speak your question clearly into the microphone...' : 'Voice input will appear here'}
              </p>
            )}
          </div>

          {/* Error Message Notice & Diagnostic Panel */}
          {detailedError && (
            <div className="mt-3 w-full max-w-lg rounded-2xl bg-red-950/40 border border-red-800/80 p-3.5 text-xs text-red-200 shadow-lg space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                  <span className="font-bold text-red-300">Speech Recognition Error</span>
                </div>
                <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider ${
                  detailedError.category === 'permission'
                    ? 'bg-red-900 text-red-100 border border-red-700'
                    : detailedError.category === 'network'
                    ? 'bg-amber-900 text-amber-200 border border-amber-700'
                    : detailedError.category === 'no-speech'
                    ? 'bg-yellow-900 text-yellow-200 border border-yellow-700'
                    : detailedError.category === 'service-unavailable'
                    ? 'bg-purple-900 text-purple-200 border border-purple-700'
                    : 'bg-gray-800 text-gray-200 border border-gray-700'
                }`}>
                  {detailedError.category.replace('-', ' ')}
                </span>
              </div>

              {/* Exact Event Error Code & Browser Info */}
              <div className="p-2 rounded-xl bg-black/50 border border-red-900/60 font-mono text-[11px] space-y-1">
                <div className="flex justify-between">
                  <span className="text-gray-400">Event Error Code:</span>
                  <span className="text-red-400 font-bold">"{detailedError.errorCode}"</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Browser:</span>
                  <span className="text-gray-300">{detailedError.browserInfo.browserName} {detailedError.browserInfo.browserVersion}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Internet Online:</span>
                  <span className={detailedError.browserInfo.isOnline ? 'text-emerald-400' : 'text-rose-400 font-bold'}>
                    {detailedError.browserInfo.isOnline ? 'Connected (online: true)' : 'Offline (online: false)'}
                  </span>
                </div>
              </div>

              {/* Message & Troubleshooting Tip */}
              <p className="text-[11px] text-gray-300 leading-relaxed">
                {detailedError.message}
              </p>
              <div className="p-2 rounded-lg bg-red-900/20 border border-red-800/40 text-[11px] text-gray-300">
                <span className="font-semibold text-amber-300">Tip: </span>
                {detailedError.troubleshootingTip}
              </div>

              {/* Action Buttons: Run Diagnostic & Retry */}
              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={handleRunDiagnostic}
                  disabled={isDiagnosing}
                  className="px-3 py-1.5 rounded-lg bg-purple-700 hover:bg-purple-600 text-white font-semibold text-xs flex items-center gap-1.5 transition disabled:opacity-50 shadow"
                >
                  <Activity className={`w-3.5 h-3.5 ${isDiagnosing ? 'animate-spin' : ''}`} />
                  {isDiagnosing ? 'Testing Microphone...' : 'Run Microphone Diagnostic'}
                </button>
                <button
                  onClick={() => setDetailedError(null)}
                  className="px-2.5 py-1.5 rounded-lg bg-safe-dark border border-safe-border text-gray-400 hover:text-white text-xs transition"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Independent Microphone Diagnostic Results Box */}
          {diagnosticResult && (
            <div className="mt-3 w-full max-w-lg rounded-2xl bg-safe-card border border-purple-500/50 p-3.5 text-xs text-gray-200 shadow-xl space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-purple-400" />
                  <span className="font-bold text-white">Microphone Hardware & Permission Diagnostic</span>
                </div>
                <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                  diagnosticResult.ok ? 'bg-emerald-900 text-emerald-200 border border-emerald-700' : 'bg-red-900 text-red-200 border border-red-700'
                }`}>
                  {diagnosticResult.ok ? 'HARDWARE OK' : 'MIC FAILED'}
                </span>
              </div>

              <div className="p-2.5 rounded-xl bg-black/60 border border-safe-border font-mono text-[11px] space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-gray-400">MediaDevices API:</span>
                  <span className="text-emerald-400">Supported (getUserMedia)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Device Label:</span>
                  <span className="text-purple-300 truncate max-w-[260px]">{diagnosticResult.deviceLabel || 'Default Microphone'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Track State:</span>
                  <span className={diagnosticResult.trackReadyState === 'live' ? 'text-emerald-400' : 'text-amber-400'}>
                    {diagnosticResult.trackReadyState} {diagnosticResult.trackMuted ? '(muted)' : ''}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-400">Peak Volume Detected:</span>
                  <div className="flex items-center gap-2">
                    <div className="w-20 bg-gray-700 h-2 rounded-full overflow-hidden">
                      <div
                        className="bg-emerald-500 h-full rounded-full transition-all"
                        style={{ width: `${Math.min(100, diagnosticResult.peakVolumeDetected)}%` }}
                      />
                    </div>
                    <span className="text-emerald-400 font-bold">{diagnosticResult.peakVolumeDetected}%</span>
                  </div>
                </div>
              </div>

              <div className="p-2 rounded-lg bg-safe-dark border border-safe-border text-[11px] leading-relaxed">
                <span className="font-semibold text-purple-300">Diagnosis Verdict: </span>
                {diagnosticResult.ok ? (
                  <span>
                    Your physical microphone hardware and browser audio capture are <strong>100% functional</strong>!
                    If SpeechRecognition still fails with <code className="text-red-400">"network"</code>, the failure is purely between Chrome's web speech client and Google's external speech servers (speech-api/v2), not your microphone hardware.
                  </span>
                ) : (
                  <span className="text-red-400">{diagnosticResult.error || diagnosticResult.summary}</span>
                )}
              </div>

              <div className="flex justify-end pt-1">
                <button
                  onClick={() => setDiagnosticResult(null)}
                  className="text-[10px] text-gray-400 hover:text-white underline"
                >
                  Close Diagnostic
                </button>
              </div>
            </div>
          )}

          {/* Voice Output Controls (Stop & Repeat) */}
          <div className="flex items-center gap-2 mt-4">
            <button
              onClick={handleStopSpeaking}
              disabled={!isSpeaking}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-safe-dark border border-safe-border text-gray-300 hover:text-white disabled:opacity-40 flex items-center gap-1.5 transition"
            >
              <Square className="w-3.5 h-3.5" />
              Stop Speaking
            </button>

            <button
              onClick={handleRepeatLast}
              disabled={!voiceSynthesis.getLastSpokenText() || isSpeaking}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-safe-dark border border-safe-border text-gray-300 hover:text-white disabled:opacity-40 flex items-center gap-1.5 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Repeat Last Answer
            </button>
          </div>
        </div>

        {/* Quick Voice Suggestion Pills */}
        <div className="px-6 py-2.5 bg-safe-dark/40 border-b border-safe-border flex items-center gap-2 overflow-x-auto text-xs no-scrollbar">
          <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider shrink-0">Try asking:</span>
          {[
            { label: '🔥 Is there any fire?', q: 'Is there any fire detected?' },
            { label: '🌡️ What is the temperature?', q: 'What is the temperature inside the shelter?' },
            { label: '👥 How many people inside?', q: 'How many people are currently inside the shelter?' },
            { label: '🛡️ Is the shelter safe?', q: 'Is the shelter safe right now?' },
            { label: '📡 Are all sensors working?', q: 'Are all the sensors working?' },
            { label: '🚨 Latest emergency alert', q: 'Tell me the latest emergency alert.' }
          ].map((item, idx) => (
            <button
              key={idx}
              onClick={() => handleUserUtterance(item.q)}
              disabled={isProcessing || isSpeaking}
              className="px-2.5 py-1 rounded-lg bg-safe-dark border border-safe-border text-gray-300 hover:text-white hover:border-purple-500 shrink-0 text-xs transition"
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Conversation Transcript Feed */}
        <div className="flex-1 p-6 overflow-y-auto space-y-4 max-h-64 bg-safe-dark/60">
          <div className="flex items-center gap-2 text-xs font-bold text-gray-400 mb-2">
            <MessageSquare className="w-3.5 h-3.5 text-purple-400" />
            <span>Voice Transcript & Conversation Memory ({messages.length})</span>
          </div>

          {messages.length === 0 ? (
            <div className="text-center py-6 text-gray-500 text-xs">
              No voice conversation yet. Click the microphone above or tap any question to begin.
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex gap-3 text-xs ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {m.role === 'assistant' && (
                  <div className="w-6 h-6 rounded-lg bg-purple-600 flex items-center justify-center text-white shrink-0 mt-0.5 shadow">
                    <Radio className="w-3.5 h-3.5" />
                  </div>
                )}
                <div
                  className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-purple-600 text-white rounded-tr-none font-medium'
                      : 'bg-safe-card border border-safe-border text-gray-200 rounded-tl-none shadow-sm'
                  }`}
                >
                  <p>{m.content}</p>
                  <span className="block text-[9px] text-gray-400/80 mt-1 text-right font-mono">
                    {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              </div>
            ))
          )}
          {streamingReply && (
            <div className="flex gap-3 text-xs justify-start">
              <div className="w-6 h-6 rounded-lg bg-purple-600 flex items-center justify-center text-white shrink-0 mt-0.5 shadow animate-pulse">
                <Radio className="w-3.5 h-3.5" />
              </div>
              <div className="max-w-[80%] rounded-2xl px-3.5 py-2.5 leading-relaxed bg-safe-card border border-purple-500/60 text-gray-200 rounded-tl-none shadow-sm">
                <p>{streamingReply}</p>
                <span className="block text-[9px] text-purple-400 mt-1 font-mono">Streaming via Ollama...</span>
              </div>
            </div>
          )}
          <div ref={transcriptEndRef} />
        </div>

        {/* Text Input Fallback (Allows typing questions if microphone is unavailable or preferred) */}
        <form onSubmit={handleTextSubmit} className="px-6 py-2 bg-safe-dark/90 border-t border-safe-border flex items-center gap-2">
          <input
            type="text"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder="Type your question for Leo (text fallback)..."
            disabled={isProcessing}
            className="flex-1 bg-black/50 border border-safe-border focus:border-purple-500 rounded-xl px-3 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none transition"
          />
          <button
            type="submit"
            disabled={!textInput.trim() || isProcessing}
            className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-semibold text-xs flex items-center gap-1 transition shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Ask</span>
          </button>
        </form>

        {/* Bottom Footer Information */}
        <div className="px-6 py-2.5 border-t border-safe-border bg-safe-card/90 flex items-center justify-between text-[11px] text-gray-400">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span>
              Grounded on Live Firebase RTDB & Supabase
              {sensorFreshness ? ` (${sensorFreshness})` : ''}
            </span>
          </div>
          <span className="font-mono text-purple-300">ESP32: SAFEHUB_ESP32_01</span>
        </div>
      </div>
    </div>
  );
};
