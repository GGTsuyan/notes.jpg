import express, { Router, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { DEFAULT_UPLOAD_LIMITS, StudyDataSchema, slugify, type StudyData } from '@notes-jpg/shared';
import { HttpError } from '../errors.js';
import type { BuildJob } from '../exports/build.js';
import { renderStudyHtml } from '../exports/html.js';
import type { OriginalFile } from '../exports/package.js';
import { releaseBuffer } from '../exports/release.js';
import { InlineRunner, type ExportRunner } from '../exports/runner.js';
import {
  limitContentLength,
  receiveWithin,
  UPLOAD_MS,
  waitingRoom,
  type ConcurrencyGate,
} from '../middleware/limits.js';
import { detectFileKind } from '../upload/signature.js';

/**
 * `Content-Disposition: attachment` with a quoted ASCII `filename` and an RFC 5987
 * `filename*` (UTF-8, percent-encoded) for clients that prefer it.
 */
export function attachmentHeader(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export const EXPORT_CONTENT_TYPES = {
  html: 'text/html; charset=utf-8',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  zip: 'application/zip',
  // notes.jpg is a real JPEG (and also HTML/PDF/ZIP once renamed): image/jpeg is accurate for
  // the downloaded file and what makes every OS treat it as a picture.
  jpg: 'image/jpeg',
} as const;

/** Multipart field names for `POST /api/export/{zip,jpg}` with originals. */
export const ZIP_DATA_FIELD = 'data';
export const ZIP_ORIGINALS_FIELD = 'originals';
/** Max size of the `data` field (same as the JSON body limit). */
const DATA_FIELD_BYTES = 5 * 1024 * 1024;

export interface ExportLimits {
  maxFiles: number;
  maxFileBytes: number;
  /** Total bytes of all originals in one request (default maxFiles × maxFileBytes). */
  maxUploadBytes?: number;
}

function sendFile(
  res: Response,
  format: keyof typeof EXPORT_CONTENT_TYPES,
  title: string,
  body: Buffer | string,
) {
  res
    .status(200)
    .set({
      'Content-Type': EXPORT_CONTENT_TYPES[format],
      'Content-Disposition': attachmentHeader(`${slugify(title)}.${format}`),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    .send(body);
}

const mb = (bytes: number) => `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;

/** multer for the zip route: text field `data` + up to `maxFiles` files named `originals`. */
function originalsUpload(limits: ExportLimits): RequestHandler {
  const handler = multer({
    storage: multer.memoryStorage(),
    defParamCharset: 'utf8',
    limits: {
      files: limits.maxFiles,
      fileSize: limits.maxFileBytes,
      fields: 1,
      fieldSize: DATA_FIELD_BYTES,
      parts: limits.maxFiles + 1,
      headerPairs: 200,
    },
  }).fields([{ name: ZIP_ORIGINALS_FIELD, maxCount: limits.maxFiles }]);

  return (req, res, next) => {
    if (!req.is('multipart/form-data')) return next();
    handler(req, res, (err?: unknown) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(
            new HttpError(
              413,
              'PAYLOAD_TOO_LARGE',
              `An original is larger than the ${mb(limits.maxFileBytes)} limit per file.`,
            ),
          );
        }
        if (err.code === 'LIMIT_FIELD_VALUE') {
          return next(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.'));
        }
        if (
          err.code === 'LIMIT_FILE_COUNT' ||
          (err.code === 'LIMIT_UNEXPECTED_FILE' && err.field === ZIP_ORIGINALS_FIELD)
        ) {
          return next(
            new HttpError(
              400,
              'VALIDATION_ERROR',
              `Too many originals: the limit is ${limits.maxFiles}.`,
            ),
          );
        }
        return next(
          new HttpError(
            400,
            'BAD_REQUEST',
            `Send the study data as “${ZIP_DATA_FIELD}” and files as “${ZIP_ORIGINALS_FIELD}”.`,
          ),
        );
      }
      next(new HttpError(400, 'BAD_REQUEST', 'The upload couldn’t be read. Please try again.'));
    });
  };
}

/**
 * Study data from a JSON body, or from multipart (`data` field + optional `originals` files,
 * checked by magic bytes). Validated with the strict schema.
 */
function readDataAndOriginals(
  req: Request,
  maxUploadBytes = Infinity,
): { data: StudyData; originals: OriginalFile[] } {
  let body: unknown = req.body;
  const originals: OriginalFile[] = [];
  if (req.is('multipart/form-data')) {
    const raw = (req.body as Record<string, unknown> | undefined)?.[ZIP_DATA_FIELD];
    if (typeof raw !== 'string') {
      throw new HttpError(
        400,
        'BAD_REQUEST',
        `Missing “${ZIP_DATA_FIELD}” field with the study data.`,
      );
    }
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, 'BAD_REQUEST', `The “${ZIP_DATA_FIELD}” field is not valid JSON.`);
    }
    const files =
      (req.files as Record<string, Express.Multer.File[]> | undefined)?.[ZIP_ORIGINALS_FIELD] ?? [];
    const total = files.reduce((sum, f) => sum + f.size, 0);
    if (total > maxUploadBytes) {
      throw new HttpError(
        413,
        'PAYLOAD_TOO_LARGE',
        `The originals are larger than the ${mb(maxUploadBytes)} limit for one file.`,
      );
    }
    for (const file of files) {
      const kind = detectFileKind(file.buffer);
      if (!kind) {
        throw new HttpError(
          415,
          'UNSUPPORTED_MEDIA_TYPE',
          'Originals must be JPG, PNG or PDF files.',
        );
      }
      originals.push({ kind, data: file.buffer });
    }
  }
  return { data: StudyDataSchema.parse(body), originals };
}

export interface ExportRouteDeps {
  limits: ExportLimits;
  /** Where builds run (worker pool in production, inline in tests). Default: inline. */
  runner?: ExportRunner;
  /** Concurrency gate for pdf/docx/zip/jpg builds (memory/CPU protection, D80). */
  gate?: ConcurrencyGate;
  /** Per-IP limiters: html/pdf/docx, and the heavier zip/jpg package builds (D79). */
  lightLimiter?: RequestHandler;
  buildLimiter?: RequestHandler;
}

const pass: RequestHandler = (_req, _res, next) => next();

/**
 * File exports generated from validated StudyData (D10, D55, D62). No AI involved.
 * Body = StudyData JSON. `/export/zip` and `/export/jpg` also accept multipart: field `data` (StudyData JSON
 * text) + optional `originals` files (JPEG/PNG/PDF by magic bytes, upload limits).
 * Order per request: rate limit → size check → concurrency slot → body → validation → build.
 */
export function exportRouter(deps: ExportRouteDeps | ExportLimits = DEFAULT_UPLOAD_LIMITS): Router {
  const options: ExportRouteDeps = 'limits' in deps ? deps : { limits: deps };
  const { limits } = options;
  const runner = options.runner ?? new InlineRunner();
  // The body (JSON or files) stays with the sender until there is a free builder.
  const gate: RequestHandler[] = [
    waitingRoom,
    options.gate?.middleware() ?? pass,
    receiveWithin(UPLOAD_MS),
  ];
  const json = express.json({ limit: DATA_FIELD_BYTES });
  const light = options.lightLimiter ?? pass;
  const heavy = options.buildLimiter ?? pass;
  const maxUpload = limits.maxUploadBytes ?? limits.maxFiles * limits.maxFileBytes;
  const sizeCheck = limitContentLength(
    maxUpload + DATA_FIELD_BYTES + 64 * 1024,
    `The originals are larger than the ${mb(maxUpload)} limit for one file.`,
  );
  const router = Router();

  /** Builds in the runner; a client that disconnects cancels its build. */
  const build = async (res: Response, job: BuildJob) => {
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);
    try {
      return await runner.run(job, { signal: controller.signal });
    } finally {
      res.off('close', onClose);
    }
  };

  // HTML is a string template (milliseconds): no gate, no worker.
  router.post('/export/html', light, (req, res) => {
    const data = StudyDataSchema.parse(req.body);
    sendFile(res, 'html', data.title, renderStudyHtml(data));
  });

  for (const format of ['pdf', 'docx'] as const) {
    router.post(`/export/${format}`, light, ...gate, json, async (req, res) => {
      const data = StudyDataSchema.parse(req.body);
      const file = await build(res, { format, data });
      sendFile(res, format, data.title, file);
    });
  }

  // zip = the package; jpg = the flagship: one file that is a JPEG, the HTML study guide, the
  // PDF reviewer and the ZIP package at once (D43, D65–D68). Same body rules for both.
  for (const format of ['zip', 'jpg'] as const) {
    router.post(
      `/export/${format}`,
      heavy,
      sizeCheck,
      ...gate,
      json,
      originalsUpload(limits),
      async (req, res) => {
        const { data, originals } = readDataAndOriginals(req, maxUpload);
        try {
          const file = await build(res, { format, data, originals, takeOriginals: true });
          // "finish": the last byte was handed to the system, nothing reads the file any more.
          res.once('finish', () => releaseBuffer(file));
          sendFile(res, format, data.title, file);
        } finally {
          // Drop the upload buffers as soon as possible (memory storage, D7).
          const files = req.files as Record<string, Express.Multer.File[]> | undefined;
          for (const f of files?.[ZIP_ORIGINALS_FIELD] ?? []) f.buffer = Buffer.alloc(0);
        }
      },
    );
  }

  return router;
}
