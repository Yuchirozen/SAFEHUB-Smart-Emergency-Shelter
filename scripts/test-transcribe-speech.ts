// scripts/test-transcribe-speech.ts
import { pipeline } from '@xenova/transformers';
import wavefile from 'wavefile';
import fs from 'fs';
import path from 'path';

async function testSpeechTranscription() {
  console.log('--- Real Speech Transcription Test (Local Offline Whisper) ---');
  const wavPath = path.resolve(process.cwd(), 'bin/whisper/jfk.wav');
  if (!fs.existsSync(wavPath)) {
    throw new Error(`File not found: ${wavPath}`);
  }

  const buffer = fs.readFileSync(wavPath);
  const wav = new wavefile.WaveFile(buffer);
  wav.toSampleRate(16000);
  wav.toBitDepth('32f');

  let samples = wav.getSamples(false, Float32Array);
  if (Array.isArray(samples)) {
    samples = samples[0]; // If stereo, take channel 0
  }

  console.log(`Audio sample loaded: ${samples.length} samples at 16,000 Hz (${(samples.length / 16000).toFixed(2)} seconds).`);

  const t0 = Date.now();
  console.log('Initializing local Whisper model...');
  const transcriber = await pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny.en', {
    quantized: true
  });
  console.log(`Pipeline ready in ${Date.now() - t0} ms.`);

  const t1 = Date.now();
  console.log('Transcribing audio...');
  const result: any = await transcriber(samples, {
    sampling_rate: 16000,
    chunk_length_s: 30,
    stride_length_s: 5
  });
  const duration = Date.now() - t1;

  console.log('\n--- TRANSCRIPTION RESULT ---');
  console.log(`Recognized Text: "${result.text.trim()}"`);
  console.log(`Inference Time: ${duration} ms`);
  console.log('Test completed successfully!\n');
}

testSpeechTranscription().catch((err) => {
  console.error('Transcription test failed:', err);
  process.exit(1);
});
