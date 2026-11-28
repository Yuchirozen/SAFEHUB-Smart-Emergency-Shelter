// scripts/test-local-whisper.ts
import { pipeline } from '@xenova/transformers';
import wavefile from 'wavefile';
import fs from 'fs';
import path from 'path';

async function testWhisper() {
  console.log('Testing local Whisper STT with @xenova/transformers...');
  const startMem = process.memoryUsage().rss / 1024 / 1024;
  console.log(`Initial RSS Memory: ${Math.round(startMem)} MB`);

  const t0 = Date.now();
  console.log('Loading pipeline automatic-speech-recognition with Xenova/whisper-tiny.en...');
  const transcriber = await pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny.en', {
    quantized: true // 8-bit quantized: ~39MB model, fast on Intel i5 CPU
  });
  const modelLoadTime = Date.now() - t0;
  console.log(`Model loaded in ${modelLoadTime} ms`);

  // Create a synthetic 1-second 16kHz sine wave audio or use a sample wav
  // Let's create a 16kHz mono WAV buffer
  const wav = new wavefile.WaveFile();
  const sampleRate = 16000;
  const numSamples = sampleRate * 2; // 2 seconds of silence/tone
  const samples = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    // 440 Hz tone with gentle envelope
    samples[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.1;
  }
  wav.fromScratch(1, sampleRate, '32f', samples);
  const wavBuffer = wav.toBuffer();

  const t1 = Date.now();
  console.log('Running test inference on audio buffer...');
  // We can pass Float32Array directly to transcriber
  const output = await transcriber(samples, {
    sampling_rate: 16000,
    chunk_length_s: 30,
    stride_length_s: 5
  });
  const inferTime = Date.now() - t1;

  const endMem = process.memoryUsage().rss / 1024 / 1024;
  console.log(`Inference finished in ${inferTime} ms`);
  console.log(`Output text: "${output.text}"`);
  console.log(`Final RSS Memory: ${Math.round(endMem)} MB (Delta: +${Math.round(endMem - startMem)} MB)`);
  console.log('Local Whisper STT is functional!');
}

testWhisper().catch((err) => {
  console.error('Whisper test failed:', err);
  process.exit(1);
});
