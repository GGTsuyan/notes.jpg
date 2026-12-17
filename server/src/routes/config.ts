import { Router } from 'express';
import { ACCEPTED_UPLOAD_TYPES, type ClientConfig } from '@notes-jpg/shared';
import type { Config } from '../config.js';

/** Public, non-secret settings for the client (upload limits, whether AI is configured). */
export function configRouter(config: Config): Router {
  const router = Router();
  router.get('/config', (_req, res) => {
    const payload: ClientConfig = {
      aiConfigured: Boolean(config.gemini.apiKey) || config.cloudflare !== null,
      limits: {
        maxFiles: config.limits.maxFiles,
        maxFileBytes: config.limits.maxFileBytes,
        maxImportBytes: config.limits.importMaxBytes,
        acceptedTypes: [...ACCEPTED_UPLOAD_TYPES],
      },
    };
    res.set('Cache-Control', 'no-store').json(payload);
  });
  return router;
}
