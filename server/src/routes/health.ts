import { Router } from 'express';
import type { HealthResponse } from '@notes-jpg/shared';
import type { Config } from '../config.js';

export function healthRouter(config: Config, version: string): Router {
  const router = Router();
  router.get('/health', (_req, res) => {
    const payload: HealthResponse = {
      status: 'ok',
      aiConfigured: Boolean(config.gemini.apiKey) || config.cloudflare !== null,
      version,
    };
    res.set('Cache-Control', 'no-store').json(payload);
  });
  return router;
}
