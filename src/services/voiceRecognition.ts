// src/services/voiceRecognition.ts
// Free, 100% Local Speech-to-Text service for LEO Voice Assistant using Whisper
// Eliminates dependence on Chrome cloud SpeechRecognition and network errors

export type SpeechRecognitionState = 'idle' | 'listening' | 'processing' | 'error';

export type VoiceErrorCategory =
  | 'permission'
  | 'no-speech'
  | 'network'
  | 'service-unavailable'
  | 'unsupported'
  | 'other';

export interface VoiceRecognitionDetailedError {
  errorCode: string;
  message: string;
  category: VoiceErrorCategory;
  browserInfo: {
    browserName: string;
    browserVersion: string;
    userAgent: string;
    isOnline: boolean;
  };
  recognitionState: SpeechRecognitionState;
  troubleshootingTip: string;
  rawEvent?: any;
}

export interface VoiceRecognitionCallbacks {
  onStart?: () => void;
  onResult?: (transcript: string, isFinal: boolean) => void;
  onError?: (error: VoiceRecognitionDetailedError) => void;
  onEnd?: () => void;
  onStateChange?: (state: SpeechRecognitionState) => void;
}

export interface MicrophoneDiagnosticResult {
  ok: boolean;
  permissionState: 'granted' | 'denied' | 'prompt' | 'unsupported';
  deviceLabel: string;
  audioTrackActive: boolean;
  trackEnabled: boolean;
  trackMuted: boolean;
  trackReadyState: string;
  peakVolumeDetected: number; // 0 - 100
  soundDetected: boolean;
  error?: string;
  summary: string;
}

export function getBrowserInfo() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'Unknown';
  let browserName = 'Unknown Browser';
  let browserVersion = 'Unknown';

  if (ua.includes('Edg/')) {
    browserName = 'Microsoft Edge';
    browserVersion = ua.split('Edg/')[1]?.split(' ')[0] || '';
  } else if (ua.includes('Chrome/')) {
    browserName = 'Google Chrome';
    browserVersion = ua.split('Chrome/')[1]?.split(' ')[0] || '';
  } else if (ua.includes('Safari/') && !ua.includes('Chrome')) {
    browserName = 'Apple Safari';
    browserVersion = ua.split('Version/')[1]?.split(' ')[0] || '';
  } else if (ua.includes('Firefox/')) {
    browserName = 'Mozilla Firefox';
    browserVersion = ua.split('Firefox/')[1]?.split(' ')[0] || '';
  }

  return {
    browserName,
    browserVersion,
    userAgent: ua,
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true
  };
}

/**
 * Pure JavaScript 16kHz 16-bit Mono WAV Encoder
 */
function encodeWAV(samples: Float32Array, sampleRate = 16000): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  function writeString(v: DataView, offset: number, string: string) {
    for (let i = 0; i < string.length; i++) {
      v.setUint8(offset + i, string.charCodeAt(i));
    }
  }

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  return buffer;
}

export class VoiceRecognitionService {
  private isListening = false;
  private callbacks: VoiceRecognitionCallbacks = {};
  private currentTranscript = '';
  private state: SpeechRecognitionState = 'idle';
  private lastDetailedError: VoiceRecognitionDetailedError | null = null;

  // Local audio recording components
  private audioStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private audioProcessor: ScriptProcessorNode | null = null;
  private audioSource: MediaStreamAudioSourceNode | null = null;
  private audioChunks: Float32Array[] = [];
  private totalSamples = 0;

  constructor() {}

  public isSupported(): boolean {
    return typeof window !== 'undefined' && Boolean(navigator?.mediaDevices?.getUserMedia);
  }

  public setCallbacks(callbacks: VoiceRecognitionCallbacks) {
    this.callbacks = callbacks;
  }

  /**
   * Starts local microphone recording.
   * State transitions to 'listening'.
   */
  public async startListening(): Promise<boolean> {
    if (!this.isSupported()) {
      const err: VoiceRecognitionDetailedError = {
        errorCode: 'unsupported',
        message: 'Microphone access is not supported in this browser.',
        category: 'unsupported',
        browserInfo: getBrowserInfo(),
        recognitionState: 'error',
        troubleshootingTip: 'Please use a modern browser that supports navigator.mediaDevices.'
      };
      this.lastDetailedError = err;
      this.setState('error');
      this.callbacks.onError?.(err);
      return false;
    }

    if (this.isListening) {
      return true;
    }

    try {
      this.audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({
        sampleRate: 16000
      });

      this.audioSource = this.audioContext.createMediaStreamSource(this.audioStream);
      // ScriptProcessor captures raw 16kHz audio frames
      this.audioProcessor = this.audioContext.createScriptProcessor(4096, 1, 1);

      this.audioChunks = [];
      this.totalSamples = 0;

      this.audioProcessor.onaudioprocess = (e) => {
        if (!this.isListening) return;
        const channelData = e.inputBuffer.getChannelData(0);
        const chunk = new Float32Array(channelData);
        this.audioChunks.push(chunk);
        this.totalSamples += chunk.length;
      };

      this.audioSource.connect(this.audioProcessor);
      this.audioProcessor.connect(this.audioContext.destination);

      this.isListening = true;
      this.lastDetailedError = null;
      this.currentTranscript = '';
      this.setState('listening');
      this.callbacks.onStart?.();
      console.log('[LEO Voice] Local audio recording started (16kHz PCM).');
      return true;
    } catch (err: any) {
      console.error('[LEO Voice] Failed to access microphone:', err);
      const isPermission = err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError';
      const detailedErr: VoiceRecognitionDetailedError = {
        errorCode: isPermission ? 'not-allowed' : 'audio-capture',
        message: isPermission
          ? 'Microphone permission was denied.'
          : err.message || 'Could not capture microphone audio.',
        category: 'permission',
        browserInfo: getBrowserInfo(),
        recognitionState: 'error',
        troubleshootingTip: isPermission
          ? 'Allow microphone access in browser settings or address bar.'
          : 'Check if microphone is connected and not locked by another application.'
      };
      this.lastDetailedError = detailedErr;
      this.setState('error');
      this.callbacks.onError?.(detailedErr);
      return false;
    }
  }

  /**
   * Stops microphone recording and transcribes locally via /api/stt/transcribe.
   * State transitions to 'processing' -> 'idle'.
   */
  public async stopListening(): Promise<string> {
    if (!this.isListening) {
      return '';
    }

    this.isListening = false;
    this.setState('processing');

    // Clean up audio hardware tracks
    try {
      this.audioProcessor?.disconnect();
      this.audioSource?.disconnect();
      this.audioStream?.getTracks().forEach((track) => track.stop());
      if (this.audioContext && this.audioContext.state !== 'closed') {
        await this.audioContext.close();
      }
    } catch (cleanErr) {
      console.warn('[LEO Voice] Audio cleanup error:', cleanErr);
    }

    // Merge audio chunks
    const allSamples = new Float32Array(this.totalSamples);
    let offset = 0;
    for (const chunk of this.audioChunks) {
      allSamples.set(chunk, offset);
      offset += chunk.length;
    }

    // If audio is too short (< 0.3s) or silent
    if (allSamples.length < 4800) {
      console.warn('[LEO Voice] Utterance was too short or empty.');
      this.setState('idle');
      this.callbacks.onEnd?.();
      return '';
    }

    try {
      // Encode to 16kHz mono WAV buffer
      const wavBuffer = encodeWAV(allSamples, 16000);
      const bytes = new Uint8Array(wavBuffer);
      let binary = '';
      const len = bytes.byteLength;
      for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const audioBase64 = btoa(binary);

      console.log(`[LEO Voice] Transcribing ${allSamples.length / 16000}s of audio via local Whisper...`);
      const res = await fetch('/api/stt/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64 })
      });

      if (!res.ok) {
        throw new Error(`Local STT returned HTTP ${res.status}`);
      }

      const data = await res.json();
      const transcribedText = data.text ? data.text.trim() : '';

      this.currentTranscript = transcribedText;
      console.log(`[LEO Voice] Local STT Recognized: "${transcribedText}"`);

      this.setState('idle');
      this.callbacks.onResult?.(transcribedText, true);
      this.callbacks.onEnd?.();
      return transcribedText;
    } catch (err: any) {
      console.error('[LEO Voice] Local transcription error:', err);
      const detailedErr: VoiceRecognitionDetailedError = {
        errorCode: 'stt-failure',
        message: `Local transcription error: ${err.message}`,
        category: 'other',
        browserInfo: getBrowserInfo(),
        recognitionState: 'error',
        troubleshootingTip: 'Verify local backend server is running on port 5001 or use text input fallback.'
      };
      this.lastDetailedError = detailedErr;
      this.setState('error');
      this.callbacks.onError?.(detailedErr);
      this.callbacks.onEnd?.();
      return '';
    }
  }

  public abort() {
    this.isListening = false;
    try {
      this.audioProcessor?.disconnect();
      this.audioSource?.disconnect();
      this.audioStream?.getTracks().forEach((track) => track.stop());
      if (this.audioContext && this.audioContext.state !== 'closed') {
        this.audioContext.close();
      }
    } catch {}
    this.setState('idle');
  }

  public getCurrentTranscript(): string {
    return this.currentTranscript;
  }

  public getState(): SpeechRecognitionState {
    return this.state;
  }

  public getLastDetailedError(): VoiceRecognitionDetailedError | null {
    return this.lastDetailedError;
  }

  private setState(state: SpeechRecognitionState) {
    this.state = state;
    this.callbacks.onStateChange?.(state);
  }
}

/**
 * Independent Hardware Microphone Diagnostic Tool
 */
export async function runMicrophoneDiagnostic(): Promise<MicrophoneDiagnosticResult> {
  if (!navigator?.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      permissionState: 'unsupported',
      deviceLabel: 'N/A',
      audioTrackActive: false,
      trackMuted: false,
      trackEnabled: false,
      trackReadyState: 'unsupported',
      peakVolumeDetected: 0,
      soundDetected: false,
      error: 'navigator.mediaDevices.getUserMedia is not supported in this browser.',
      summary: 'Browser does not support the MediaDevices API.'
    };
  }

  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;

  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const audioTrack = stream.getAudioTracks()[0];

    if (!audioTrack) {
      return {
        ok: false,
        permissionState: 'granted',
        deviceLabel: 'No Audio Track Found',
        audioTrackActive: false,
        trackEnabled: false,
        trackMuted: false,
        trackReadyState: 'none',
        peakVolumeDetected: 0,
        soundDetected: false,
        error: 'No active audio track found in media stream.',
        summary: 'Microphone permission was granted, but no input tracks are sending audio.'
      };
    }

    audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);

    const dataArray = new Uint8Array(analyser.frequencyBinCount);
    let peakVolume = 0;

    for (let i = 0; i < 5; i++) {
      analyser.getByteFrequencyData(dataArray);
      let sum = 0;
      for (let j = 0; j < dataArray.length; j++) {
        sum += dataArray[j];
      }
      const avg = sum / dataArray.length;
      if (avg > peakVolume) peakVolume = avg;
      await new Promise((r) => setTimeout(r, 60));
    }

    const volumePercent = Math.min(100, Math.round((peakVolume / 128) * 100));

    return {
      ok: true,
      permissionState: 'granted',
      deviceLabel: audioTrack.label || 'Default System Microphone',
      audioTrackActive: audioTrack.readyState === 'live',
      trackEnabled: audioTrack.enabled,
      trackMuted: audioTrack.muted,
      trackReadyState: audioTrack.readyState,
      peakVolumeDetected: volumePercent,
      soundDetected: volumePercent > 3,
      summary: 'Microphone hardware and browser permissions are fully operational.'
    };
  } catch (err: any) {
    return {
      ok: false,
      permissionState: 'denied',
      deviceLabel: 'Unavailable',
      audioTrackActive: false,
      trackEnabled: false,
      trackMuted: false,
      trackReadyState: 'error',
      peakVolumeDetected: 0,
      soundDetected: false,
      error: err.name || err.message,
      summary: `Microphone access failed: ${err.message}`
    };
  } finally {
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
    }
    if (audioCtx && audioCtx.state !== 'closed') {
      try {
        await audioCtx.close();
      } catch {}
    }
  }
}

export const voiceRecognition = new VoiceRecognitionService();
