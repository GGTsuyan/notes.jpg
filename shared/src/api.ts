// Must run before any schema is created (Zod jitless in browsers, D82).
import './csp.js';
import { z } from 'zod';

/** Machine-readable error codes returned by the API. */
export const API_ERROR_CODES = [
  'NOT_FOUND',
  'BAD_REQUEST',
  'VALIDATION_ERROR',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'RATE_LIMITED',
  'QUOTA_EXCEEDED',
  'AI_NOT_CONFIGURED',
  'AI_ERROR',
  /** A reader's safety check refused the pages (502). */
  'CONTENT_DECLINED',
  'INTERNAL_ERROR',
  /** Import: the file isn't a notes.jpg export (e.g. a normal photo). */
  'NOT_AN_EXPORT',
  /** Import: the export was made with a newer, unknown schema version. */
  'UNSUPPORTED_EXPORT_VERSION',
  /** Import: the export is recognised but damaged or invalid. */
  'INVALID_EXPORT',
  /** Process: a notes.jpg export was uploaded for AI reading (open it instead). */
  'IS_EXPORT',
  /** Too many heavy requests are running on the server right now (503 + Retry-After). */
  'SERVER_BUSY',
  /** Building an export took longer than EXPORT_TIMEOUT_MS (503). */
  'EXPORT_TIMEOUT',
  /** So many people are waiting that nobody else can join the line (503 + Retry-After). */
  'LINE_FULL',
  /** The place in line is unknown: used, expired, or the server restarted (404). Join again. */
  'PLACE_GONE',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** Shape of every error response body: `{ error: { code, message } }`. */
export const ApiErrorBodySchema = z.object({
  error: z.object({
    code: z.string().min(1).max(64),
    message: z.string().max(1_000),
    details: z.unknown().optional(),
  }),
});

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode | (string & {});
    message: string;
    details?: unknown;
  };
}

/** Request header of `POST /api/process` with the id of a place in line whose turn it is. */
export const PLACE_HEADER = 'X-Queue-Place';

/** `POST /api/queue` and `GET /api/queue/:id`: a place in line for reading notes (D108). */
export const QueueStatusSchema = z.discriminatedUnion('state', [
  z.object({
    id: z.string().min(1).max(100),
    state: z.literal('waiting'),
    /** 1 = next. */
    position: z.number().int().min(1),
    waitSeconds: z.number().min(0),
  }),
  /** Send the pages now. */
  z.object({ id: z.string().min(1).max(100), state: z.literal('ready') }),
  /** The pages are being read; `ahead` is set when the built-in reader has them. */
  z.object({
    id: z.string().min(1).max(100),
    state: z.literal('reading'),
    ahead: z.number().int().min(0).optional(),
    waitSeconds: z.number().min(0).optional(),
  }),
]);
export type QueueStatus = z.infer<typeof QueueStatusSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  aiConfigured: z.boolean(),
  version: z.string(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/** `GET /api/config` — public, non-secret settings the client needs. */
export const ClientConfigSchema = z.object({
  aiConfigured: z.boolean(),
  limits: z.object({
    maxFiles: z.number().int().positive(),
    maxFileBytes: z.number().int().positive(),
    /** Max size of a file opened with “Open a notes.jpg file” (POST /api/import). */
    maxImportBytes: z.number().int().positive().optional(),
    acceptedTypes: z.array(z.string()),
  }),
});

export type ClientConfig = z.infer<typeof ClientConfigSchema>;

/** Where an imported StudyData came from (detected by content, never by file name). */
export const IMPORT_SOURCES = ['notes-jpg', 'html', 'zip', 'json'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

/** One original page file restored from an export's `originals/` folder (base64 bytes). */
export const ImportedOriginalSchema = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
  data: z.string(),
});
export type ImportedOriginal = z.infer<typeof ImportedOriginalSchema>;

/**
 * `POST /api/import` response. `data` is validated separately with the strict StudyData schema.
 * `originalsOmitted` counts originals found in the file but not returned (over the size limits).
 */
export const ImportResponseSchema = z.object({
  data: z.unknown(),
  source: z.enum(IMPORT_SOURCES),
  originals: z.array(ImportedOriginalSchema).max(100),
  originalsOmitted: z.number().int().min(0),
  notice: z.string().max(500).optional(),
});
