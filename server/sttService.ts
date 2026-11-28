// server/sttService.ts
// Free, 100% Local Speech-to-Text Service using Whisper (quantized whisper-tiny.en)

import { pipeline } from '@xenova/transformers';
import wavefile from 'wavefile';

let transcriberInstance: any = null;
let isInitializing = false;
let initPromise: Promise<any> | null = null;

/**
 * Initializes and caches the local Whisper pipeline.
 * Model runs 100% offline using ONNX runtime on the local CPU.
 */
export async function getTranscriber(): Promise<any> {
  if (transcriberInstance) {
    return transcriberInstance;
  }

  if (isInitializing && initPromise) {
    return initPromise;
  }

  isInitializing = true;
  initPromise = (async () => {
    try {
      console.log('[STT] Initializing local Whisper STT engine (Xenova/whisper-tiny.en)...');
      const transcriber = await pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny.en', {
        quantized: true
      });
      transcriberInstance = transcriber;
      console.log('[STT] Local Whisper STT engine ready.');
      return transcriber;
    } catch (err: any) {
      console.error('[STT] Failed to initialize Whisper pipeline:', err.message);
      throw err;
    } finally {
      isInitializing = false;
    }
  })();

  return initPromise;
}

/**
 * Transcribes audio buffer (WAV / PCM 16kHz float32) to text.
 */
export async function transcribeAudioBuffer(audioBuffer: Buffer): Promise<string> {
  const transcriber = await getTranscriber();

  let samples: Float32Array;

  try {
    const wav = new wavefile.WaveFile(audioBuffer);
    wav.toSampleRate(16000);
    wav.toBitDepth('32f');
    const rawSamples = wav.getSamples(false, Float32Array);
    samples = Array.isArray(rawSamples) ? rawSamples[0] : rawSamples;
  } catch (err: any) {
    // If raw float32 buffer was passed directly
    if (audioBuffer.length % 4 === 0) {
      samples = new Float32Array(
        audioBuffer.buffer,
        audioBuffer.byteOffset,
        audioBuffer.byteLength / 4
      );
    } else {
      throw new Error(`Audio decoding failed: ${err.message}. Please send valid WAV (16kHz PCM).`);
    }
  }

  if (!samples || samples.length === 0) {
    return '';
  }

  const result: any = await transcriber(samples, {
    sampling_rate: 16000,
    chunk_length_s: 30,
    stride_length_s: 5
  });

  return result?.text?.trim() || '';
}
