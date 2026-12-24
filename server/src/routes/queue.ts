import { Router, type RequestHandler } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import type { QueueStatus } from '@notes-jpg/shared';
import { HttpError } from '../errors.js';
import type { WaitingLine } from '../queue.js';

export interface QueueRouteDeps {
  line: WaitingLine;
  /** Per-IP limit on joining. */
  limiter: RequestHandler;
  /** What `/api/process` would refuse anyway (not set up, daily limits), before anyone waits. */
  checks: readonly RequestHandler[];
  maxUploadBytes: number;
}

const JoinSchema = z.object({ bytes: z.number().int().min(0).optional() });

/** The waiting line for `/api/process` (D108): take a place, ask about it, give it up. */
export function queueRouter({ line, limiter, checks, maxUploadBytes }: QueueRouteDeps): Router {
  const router = Router();
  router.use('/queue', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post('/queue', limiter, ...checks, (req, res) => {
    const body = JoinSchema.safeParse(req.body ?? {});
    if (!body.success) throw new HttpError(400, 'BAD_REQUEST', 'The request couldn’t be read.');
    // Unknown size: count it as a full one. Too large is refused with its own message on upload.
    const bytes = Math.min(body.data.bytes ?? maxUploadBytes, maxUploadBytes);
    const place = line.join(ipKeyGenerator(req.ip ?? ''), bytes);
    if (!place) {
      throw new HttpError(
        503,
        'LINE_FULL',
        'A lot of people are reading notes right now, and the line is full. Please try again in a few minutes.',
        undefined,
        { 'Retry-After': '120' },
      );
    }
    res.json({ id: place.id, ...place.status } satisfies QueueStatus);
  });

  router.get('/queue/:id', (req, res) => {
    const { id } = req.params;
    const status = line.ask(id);
    if (!status) throw new HttpError(404, 'PLACE_GONE', 'This place in line has expired.');
    res.json({ id, ...status } satisfies QueueStatus);
  });

  router.delete('/queue/:id', (req, res) => {
    line.leave(req.params.id);
    res.status(204).end();
  });

  return router;
}
