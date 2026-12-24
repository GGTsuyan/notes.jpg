import { PLACE_HEADER } from '@notes-jpg/shared';
import { Router, type RequestHandler } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import type { Config } from '../config.js';
import { HttpError } from '../errors.js';
import { processSocketTimeoutMs } from '../http.js';
import type { Logger } from '../middleware/errors.js';
import {
  createRateLimiter,
  limitContentLength,
  receiveWithin,
  secondsUntilUtcMidnight,
  UPLOAD_MS,
  type RateLimitStoreFactory,
} from '../middleware/limits.js';
import { createUploadMiddleware } from '../middleware/upload.js';
import { AiOutputError, normalizeStudyData } from '../ai/normalize.js';
import { withMorePractice } from '../ai/practice.js';
import { Turns } from '../ai/local/turns.js';
import { AiProviderError, type AiProvider } from '../ai/provider.js';
import { WaitingLine, type Visit } from '../queue.js';
import type { DailyQuota } from '../quota.js';
import { prepareUpload, type UploadedFile } from '../upload/prepare.js';
import { queueRouter } from './queue.js';

export interface ProcessRouteDeps {
  config: Config;
  /** `null` when no API key is configured → 503 AI_NOT_CONFIGURED. */
  provider: AiProvider | null;
  /** Used once the daily Gemini quota is spent: the outside backups and/or the local reader (omitted = reject with 429). */
  localProvider?: AiProvider | null;
  quota: DailyQuota;
  logger: Logger;
  now: () => Date;
  /** Shared rate-limit store factory (several instances); default in-memory. */
  rateLimitStore?: RateLimitStoreFactory;
  /** The waiting line (default: from the config, without knowing the readers' limits). */
  line?: WaitingLine;
}

const QUOTA_MESSAGE =
  'The free daily limit for reading notes has been reached. Please try again later (it resets daily).';

const DAY_MESSAGE =
  'You’ve reached today’s limit for reading notes from this network. Please try again tomorrow.';

/** How long to try again after when every slot is taken. */
const BUSY_RETRY_SECONDS = '10';

const mb = (bytes: number) => `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;

/** Friendly client-facing error for an AI failure (raw upstream details stay in the logs). */
function aiFailureToHttp(err: AiProviderError): HttpError {
  switch (err.kind) {
    case 'quota':
      // Upstream (Google) quota: their per-minute/day limits; a minute is a fair first retry.
      return new HttpError(429, 'QUOTA_EXCEEDED', QUOTA_MESSAGE, undefined, {
        'Retry-After': '60',
      });
    case 'timeout':
      return new HttpError(
        502,
        'AI_ERROR',
        'Reading the notes took too long. Try again, or upload fewer pages at a time.',
      );
    case 'busy':
      return new HttpError(
        502,
        'AI_ERROR',
        'The reader is busy right now. Please try again in a minute.',
      );
    case 'blocked':
      // Its own code: the app doesn't offer to type the text of declined pages (D99).
      return new HttpError(
        502,
        'CONTENT_DECLINED',
        'These pages couldn’t be read because the reader declined their content. Try different pages.',
      );
    case 'recitation':
      return new HttpError(
        502,
        'AI_ERROR',
        'The reader stopped because these pages closely match published text, like a textbook, and they couldn’t be read another way. Try again, or upload fewer pages at a time.',
      );
    case 'too_long':
      return new HttpError(
        502,
        'AI_ERROR',
        'There was too much text to read in one go. Try uploading fewer pages at a time.',
      );
    default:
      return new HttpError(
        502,
        'AI_ERROR',
        'The notes couldn’t be read this time. Try again, or use clearer photos.',
      );
  }
}

export function processRouter(deps: ProcessRouteDeps): Router {
  const { config, provider, quota, logger } = deps;
  const router = Router();

  const perMinute = createRateLimiter(
    {
      name: 'process-minute',
      windowMs: 60_000,
      limit: config.limits.rateLimitPerMin,
      message: 'Too many requests. Please wait a minute and try again.',
    },
    deps.rateLimitStore,
  );
  // Fair share of the global daily quota: one IP can't use it all (only successful reads count).
  const perDay = createRateLimiter(
    {
      name: 'process-day',
      windowMs: 24 * 60 * 60_000,
      limit: config.limits.aiPerIpPerDay,
      countOnlySuccess: true,
      message: DAY_MESSAGE,
    },
    deps.rateLimitStore,
  );
  const usedUpToday: RequestHandler = async (req, _res, next) => {
    // Only a look: joining the line is not a read.
    const used = await perDay.getKey(ipKeyGenerator(req.ip ?? ''));
    if ((used?.totalHits ?? 0) < config.limits.aiPerIpPerDay) return next();
    next(new HttpError(429, 'RATE_LIMITED', DAY_MESSAGE, undefined, { 'Retry-After': '3600' }));
  };
  const quotaError = () =>
    new HttpError(429, 'QUOTA_EXCEEDED', QUOTA_MESSAGE, undefined, {
      'Retry-After': String(secondsUntilUtcMidnight(deps.now())),
    });

  // Checked before the body is read, so no upload is wasted when processing can't happen.
  const requireAi: RequestHandler = (_req, _res, next) => {
    if (!provider) {
      next(
        new HttpError(
          503,
          'AI_NOT_CONFIGURED',
          'Reading notes isn’t set up on this server yet. Please try again later.',
        ),
      );
      return;
    }
    if (quota.remaining() <= 0 && !deps.localProvider) {
      next(quotaError());
      return;
    }
    next();
  };

  const maxUpload = Math.min(
    config.limits.maxUploadBytes,
    config.limits.maxFiles * config.limits.maxFileBytes,
  );
  const sizeCheck = limitContentLength(
    maxUpload + 64 * 1024, // multipart boundaries and headers
    `The upload is larger than the ${mb(maxUpload)} limit for one request. Upload fewer pages at a time.`,
  );
  const line =
    deps.line ??
    new WaitingLine({
      slots: config.concurrency.ai,
      maxBytes: config.concurrency.aiTotalBytes,
      maxWaiting: config.concurrency.lineMax,
    });
  router.use(
    queueRouter({
      line,
      // Several tries per read are normal (a new place after a lost one).
      limiter: createRateLimiter(
        {
          name: 'queue-minute',
          windowMs: 60_000,
          limit: 3 * config.limits.rateLimitPerMin,
          message: 'Too many requests. Please wait a minute and try again.',
        },
        deps.rateLimitStore,
      ),
      checks: [requireAi, usedUpToday],
      maxUploadBytes: maxUpload,
    }),
  );
  const placeOf = (req: Parameters<RequestHandler>[0]) => req.get(PLACE_HEADER) || undefined;
  /** Joining the line was limited already, and the line decides the pace. */
  const perMinuteWithoutPlace: RequestHandler = (req, res, next) =>
    line.isReady(placeOf(req)) ? next() : perMinute(req, res, next);

  /** Takes the slot before the body is read, and frees it exactly once when the response ends. */
  const enterLine: RequestHandler = (req, res, next) => {
    const declared = Number(req.headers['content-length']);
    const visit = line.enter(placeOf(req), Number.isFinite(declared) ? declared : maxUpload);
    if (!visit) {
      next(
        new HttpError(
          503,
          'SERVER_BUSY',
          'Other notes are being read right now. Please try again in a few seconds.',
          undefined,
          { 'Retry-After': BUSY_RETRY_SECONDS },
        ),
      );
      return;
    }
    res.locals.visit = visit;
    res.once('close', () => visit.done(false));
    next();
  };
  /** Large photos take a lot of memory while they are made smaller: one upload at a time. */
  const preparing = new Turns();

  const upload = createUploadMiddleware({
    maxFiles: config.limits.maxFiles,
    maxFileBytes: config.limits.maxFileBytes,
  });

  router.post(
    '/process',
    perMinuteWithoutPlace,
    perDay,
    requireAi,
    sizeCheck,
    enterLine,
    receiveWithin(UPLOAD_MS),
    upload,
    async (req, res) => {
      const files = (Array.isArray(req.files) ? req.files : []) as UploadedFile[];
      const visit = res.locals.visit as Visit;
      // The upload is in; nothing is sent until a reader answers, and several may take a turn.
      // Node goes back to the server-wide idle timeout for the next request on this connection.
      res.setTimeout(processSocketTimeoutMs(config));

      // Abort the upstream call if the client cancels (closes the connection) mid-request.
      const controller = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.on('close', onClose);

      try {
        const endTurn = await preparing.take(controller.signal).catch(() => {
          throw aiFailureToHttp(new AiProviderError('aborted', 'Client disconnected'));
        });
        const prepared = await prepareUpload(files).finally(endTurn);
        // The smaller copies are used from here on.
        for (const file of files) file.buffer = Buffer.alloc(0);
        // Quota left → Gemini (its backups, Cloudflare, Microsoft, then the local reader). None left → the same without Gemini.
        let active: AiProvider = provider!;
        if (!quota.tryConsume()) {
          if (!deps.localProvider) throw quotaError();
          active = deps.localProvider;
        }
        const started = Date.now();
        visit.started();
        let raw: unknown;
        try {
          raw = await active.extract(prepared, {
            signal: controller.signal,
            onBuiltIn: (ahead) => visit.builtIn(ahead),
          });
        } catch (err) {
          if (err instanceof AiProviderError) {
            if (err.kind !== 'aborted') {
              logger.error(`[process] ${active.name} failed (${err.kind}): ${err.message}`);
            }
            throw aiFailureToHttp(err);
          }
          logger.error(`[process] ${active.name} failed unexpectedly`, err);
          throw aiFailureToHttp(new AiProviderError('upstream', 'unexpected'));
        }

        try {
          const data = withMorePractice(
            normalizeStudyData(raw, { pages: prepared.pages, now: deps.now() }),
          );
          logger.info(
            `[process] ${prepared.pages.length} page(s) read in ${Date.now() - started} ms ` +
              `(${data.topics.length} topics, ${data.flashcards.length} cards, ${data.quiz.length} questions)`,
          );
          visit.done(true);
          res.set('Cache-Control', 'no-store').json({ data });
        } catch (err) {
          if (err instanceof AiOutputError) {
            logger.error(`[process] invalid AI output: ${err.message}`, err.issues ?? '');
            throw new HttpError(
              502,
              'AI_ERROR',
              'The notes couldn’t be turned into study material this time. Please try again.',
            );
          }
          throw err;
        }
      } finally {
        res.off('close', onClose);
        // Drop references to the upload buffers as soon as we're done (memory storage, D7).
        for (const file of files) file.buffer = Buffer.alloc(0);
      }
    },
  );

  return router;
}
