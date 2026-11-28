// server/elevenLabsRoutes.ts
// Express router for ElevenLabs Voice API endpoints

import { Router, Request, Response } from 'express';
import { elevenLabsService, ElevenLabsService } from './elevenLabsService';

export function createElevenLabsRouter(): Router {
  const router = Router();

  /**
   * Status check for Leo's voice engine
   */
  router.get('/status', async (_req: Request, res: Response) => {
    const isConfigured = elevenLabsService.isConfigured();
    const voiceId = elevenLabsService.getVoiceId();
    const keyValidation = elevenLabsService.validateKeyFormat();

    return res.json({
      ok: true,
      provider: 'ElevenLabs',
      configured: isConfigured,
      keyValidation,
      activeVoiceId: voiceId,
      defaultModel: ElevenLabsService.DEFAULT_MODEL_ID,
      voiceName: 'Eric - Smooth, Trustworthy (Leo Emergency Operations Voice)',
      streamingSupported: true
    });
  });

  /**
   * Account details & quota inspection
   */
  router.get('/account', async (_req: Request, res: Response) => {
    const keyValidation = elevenLabsService.validateKeyFormat();
    if (!keyValidation.valid) {
      return res.status(400).json({
        ok: false,
        error: 'INVALID_API_KEY_FORMAT',
        reason: keyValidation.reason
      });
    }

    const result = await elevenLabsService.getAccountDetails();
    if (!result.ok) {
      return res.status(502).json({
        ok: false,
        error: 'ELEVENLABS_UNAVAILABLE',
        message: result.error
      });
    }

    return res.json({
      ok: true,
      account: result.data
    });
  });

  /**
   * Available voices on the account
   */
  router.get('/voices', async (_req: Request, res: Response) => {
    const result = await elevenLabsService.getVoices();
    if (!result.ok) {
      return res.status(502).json({
        ok: false,
        error: 'ELEVENLABS_UNAVAILABLE',
        message: result.error
      });
    }

    return res.json({
      ok: true,
      voices: result.voices
    });
  });

  /**
   * Streaming Text-to-Speech Endpoint
   * Returns live audio/mpeg stream directly from ElevenLabs.
   */
  router.post('/stream', async (req: Request, res: Response) => {
    const { text, voiceId, modelId } = req.body;

    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ ok: false, error: 'MISSING_TEXT', message: 'Text string is required' });
    }

    const keyValidation = elevenLabsService.validateKeyFormat();
    if (!keyValidation.valid) {
      return res.status(400).json({
        ok: false,
        error: 'INVALID_API_KEY_FORMAT',
        message: keyValidation.reason
      });
    }

    await elevenLabsService.streamSpeechToResponse(text, res, { voiceId, modelId });
  });

  /**
   * Buffered Text-to-Speech Endpoint
   * Returns complete audio/mpeg payload or cached response.
   */
  router.post('/synthesize', async (req: Request, res: Response) => {
    const { text, voiceId } = req.body;

    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ ok: false, error: 'MISSING_TEXT', message: 'Text string is required' });
    }

    const keyValidation = elevenLabsService.validateKeyFormat();
    if (!keyValidation.valid) {
      return res.status(400).json({
        ok: false,
        error: 'INVALID_API_KEY_FORMAT',
        message: keyValidation.reason
      });
    }

    const result = await elevenLabsService.generateSpeechBuffer(text, voiceId);
    if (!result.ok || !result.buffer) {
      return res.status(502).json({
        ok: false,
        error: 'SYNTHESIS_FAILED',
        message: result.error
      });
    }

    res.setHeader('Content-Type', result.contentType || 'audio/mpeg');
    res.setHeader('Content-Length', result.buffer.length);
    return res.send(result.buffer);
  });

  return router;
}
