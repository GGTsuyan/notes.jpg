import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import type { Config } from '../config.js';
import { HttpError } from '../errors.js';
import {
  ConcurrencyGate,
  createRateLimiter,
  limitContentLength,
  receiveWithin,
  UPLOAD_MS,
  waitingRoom,
  type RateLimitStoreFactory,
} from '../middleware/limits.js';
import { DEFAULT_IMPORT_LIMITS, importStudyFile, type ImportLimits } from '../import/extract.js';

/** Multipart field name for `POST /api/import` (exactly one file). */
export const IMPORT_FIELD = 'file';

const mb = (bytes: number) => `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;

function importUpload(maxBytes: number): RequestHandler {
  const handler = multer({
    storage: multer.memoryStorage(),
    defParamCharset: 'utf8',
    limits: { files: 1, fileSize: maxBytes, fields: 0, parts: 1, headerPairs: 100 },
  }).single(IMPORT_FIELD);

  return (req, res, next) => {
    if (!req.is('multipart/form-data')) {
      next(
        new HttpError(400, 'BAD_REQUEST', `Send the file as multipart field “${IMPORT_FIELD}”.`),
      );
      return;
    }
    handler(req, res, (err?: unknown) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(
            new HttpError(
              413,
              'PAYLOAD_TOO_LARGE',
              `The file is larger than the ${mb(maxBytes)} limit for opening a notes.jpg file.`,
            ),
          );
        }
        if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_PART_COUNT') {
          return next(new HttpError(400, 'VALIDATION_ERROR', 'Open one file at a time.'));
        }
        return next(
          new HttpError(400, 'BAD_REQUEST', `Send the file as multipart field “${IMPORT_FIELD}”.`),
        );
      }
      next(new HttpError(400, 'BAD_REQUEST', 'The file couldn’t be read. Please try again.'));
    });
  };
}

export interface ImportRouteDeps {
  config: Config;
  limits?: Partial<ImportLimits>;
  rateLimitStore?: RateLimitStoreFactory;
  gate?: ConcurrencyGate;
}

/**
 * `POST /api/import` — reopen a previously exported file (D70). By design this router has no
 * access to the AI provider or the daily quota: reopening never reads notes again and never
 * costs quota. Rate-limited per IP like /api/process (it parses up to MAX_IMPORT_MB).
 */
export function importRouter({ config, limits, rateLimitStore, gate }: ImportRouteDeps): Router {
  const router = Router();
  const importLimits: ImportLimits = {
    ...DEFAULT_IMPORT_LIMITS,
    maxOriginals: Math.max(DEFAULT_IMPORT_LIMITS.maxOriginals, config.limits.maxFiles),
    maxOriginalBytes: config.limits.maxFileBytes,
    ...limits,
  };

  const limiter = createRateLimiter(
    {
      name: 'import-minute',
      windowMs: 60_000,
      limit: config.limits.importPerMin,
      message: 'Too many files opened in a short time. Please wait a minute and try again.',
    },
    rateLimitStore,
  );
  const importGate =
    gate ??
    new ConcurrencyGate({
      name: 'import',
      max: config.concurrency.import,
      maxQueue: config.concurrency.importQueue,
      retryAfterSeconds: 10,
    });
  const sizeCheck = limitContentLength(
    config.limits.importMaxBytes + 64 * 1024,
    `The file is larger than the ${mb(config.limits.importMaxBytes)} limit for opening a notes.jpg file.`,
  );

  router.post(
    '/import',
    limiter,
    sizeCheck,
    waitingRoom,
    importGate.middleware(),
    receiveWithin(UPLOAD_MS),
    importUpload(config.limits.importMaxBytes),
    (req, res) => {
      const file = req.file;
      if (!file) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'No file was sent. Choose a notes.jpg file.');
      }
      try {
        const result = importStudyFile(file.buffer, importLimits);
        res.set('Cache-Control', 'no-store').json({
          data: result.data,
          source: result.source,
          originals: result.originals.map((o) => ({
            name: o.name,
            type: o.type,
            data: o.data.toString('base64'),
          })),
          originalsOmitted: result.originalsOmitted,
          ...(result.notice ? { notice: result.notice } : {}),
        });
      } finally {
        file.buffer = Buffer.alloc(0);
      }
    },
  );

  return router;
}
