import { z } from 'zod';

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const intInRange = (min: number, max: number, fallback: number) =>
  z.preprocess(emptyToUndefined, z.coerce.number().int().min(min).max(max).default(fallback));

const EnvSchema = z.object({
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(['development', 'production', 'test']).default('development'),
  ),
  PORT: intInRange(1, 65_535, 3001),
  /** Interface to bind. Unset = Node's default (all interfaces, IPv4 + IPv6); the Docker image sets 0.0.0.0. */
  HOST: z.preprocess(emptyToUndefined, z.string().trim().max(255).optional()),
  GEMINI_API_KEY: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  GEMINI_MODEL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]+$/, 'GEMINI_MODEL must be a plain model id')
      .default('gemini-3.5-flash-lite'),
  ),
  /** Backup models tried in order when GEMINI_MODEL fails (own free quota each). */
  GEMINI_FALLBACK_MODELS: z.preprocess(
    (v) => (typeof v === 'string' ? v : undefined),
    z
      .string()
      .default('gemini-3.6-flash,gemini-3.1-flash-lite')
      .transform((v) =>
        v
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean),
      )
      .pipe(
        z.array(
          z
            .string()
            .regex(/^[A-Za-z0-9._-]+$/, 'GEMINI_FALLBACK_MODELS must be plain model ids')
            .max(100),
        ),
      ),
  ),
  /** Backup AI on Cloudflare Workers AI, after the Gemini models (D93). Both must be set to use it. */
  CLOUDFLARE_ACCOUNT_ID: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .regex(/^[A-Fa-f0-9]{32}$/, 'CLOUDFLARE_ACCOUNT_ID must be the 32-character account id')
      .optional(),
  ),
  CLOUDFLARE_API_TOKEN: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  CLOUDFLARE_MODEL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .regex(/^@[A-Za-z0-9._/-]+$/, 'CLOUDFLARE_MODEL must be a Workers AI model id like @cf/…')
      .default('@cf/mistralai/mistral-small-3.1-24b-instruct'),
  ),
  /** Cloudflare requests per UTC day (stays inside the free 10,000-neuron allowance). */
  CLOUDFLARE_DAILY_LIMIT: intInRange(1, 10_000, 20),
  /** Backup text reader on Azure Document Intelligence, after Cloudflare (D98). Both must be set. */
  AZURE_DOCUMENT_ENDPOINT: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      // The key is sent here, so only Microsoft's own addresses are accepted.
      .regex(
        /^https:\/\/[A-Za-z0-9-]+\.(?:cognitiveservices\.azure\.com|api\.cognitive\.microsoft\.com)\/?$/,
        'AZURE_DOCUMENT_ENDPOINT must look like https://<name>.cognitiveservices.azure.com',
      )
      .optional(),
  ),
  AZURE_DOCUMENT_KEY: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  /** Azure pages per UTC day (the free tier allows 500 a month). */
  AZURE_DOCUMENT_DAILY_PAGES: intInRange(1, 10_000, 15),
  /** Requests per minute to each Gemini model, just under the free limit (D109). */
  GEMINI_PER_MINUTE: intInRange(1, 10_000, 12),
  /** Read notes without AI (OCR / PDF text) when every Gemini model fails or the quota is used up. */
  LOCAL_FALLBACK: z.preprocess(emptyToUndefined, z.enum(['true', 'false']).default('true')),
  AI_TIMEOUT_MS: intInRange(5_000, 600_000, 90_000),
  MAX_FILES: intInRange(1, 50, 10),
  MAX_FILE_MB: intInRange(1, 50, 10),
  /** Max size of a notes.jpg / .html / .zip / .json opened via /api/import. */
  MAX_IMPORT_MB: intInRange(1, 200, 40),
  /** Max total bytes of one /api/process request (all files) and of the originals of one export. */
  MAX_UPLOAD_MB: intInRange(1, 500, 50),
  DAILY_QUOTA: intInRange(1, 1_000_000, 200),
  /** Per-IP limits (per minute unless noted). Counters are per process (D79). */
  RATE_LIMIT_PER_MIN: intInRange(1, 10_000, 40),
  AI_PER_IP_PER_DAY: intInRange(1, 1_000_000, 60),
  RATE_LIMIT_IMPORT_PER_MIN: intInRange(1, 10_000, 10),
  RATE_LIMIT_EXPORT_PER_MIN: intInRange(1, 10_000, 30),
  RATE_LIMIT_BUILD_PER_MIN: intInRange(1, 10_000, 10),
  /** Concurrency caps (memory protection, D80). */
  AI_CONCURRENCY: intInRange(1, 32, 6),
  /** Declared MB of all uploads being read at once; one upload alone is always accepted. */
  AI_TOTAL_UPLOAD_MB: intInRange(1, 2_000, 100),
  /** People who can wait in line for a read (D108). */
  LINE_MAX: intInRange(1, 10_000, 200),
  IMPORT_CONCURRENCY: intInRange(1, 32, 2),
  EXPORT_CONCURRENCY: intInRange(1, 16, 1),
  EXPORT_QUEUE: intInRange(0, 100, 20),
  IMPORT_QUEUE: intInRange(0, 100, 20),
  EXPORT_TIMEOUT_MS: intInRange(5_000, 600_000, 60_000),
  /** Build exports in worker threads (default) or on the main thread ("false"). */
  EXPORT_WORKERS: z.preprocess(emptyToUndefined, z.enum(['true', 'false']).default('true')),
  /** HTTP server timeouts (slow-client protection). */
  HEADERS_TIMEOUT_MS: intInRange(1_000, 120_000, 20_000),
  /** The wait for a free builder included; the upload itself gets 5 minutes (`receiveWithin`). */
  REQUEST_TIMEOUT_MS: intInRange(5_000, 3_600_000, 900_000),
  /**
   * Express `trust proxy`: "false", "true" (never behind an untrusted network), a hop count such
   * as "1", or a comma list of addresses/subnets/presets ("loopback, 10.0.0.0/8"). Default: 1 in
   * production (one reverse proxy, as on Render/Railway/Fly), false otherwise.
   */
  TRUST_PROXY: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .max(500)
      .regex(/^[A-Za-z0-9.:/, _-]+$/, 'TRUST_PROXY must be true, false, a number or addresses')
      .optional(),
  ),
  /** Built client to serve (default: ../client/dist next to the server package, if present). */
  CLIENT_DIST: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
});

export type TrustProxy = boolean | number | string;

/** Parses TRUST_PROXY (see EnvSchema) into an Express `trust proxy` value. */
export function parseTrustProxy(value: string | undefined, isProduction: boolean): TrustProxy {
  if (value === undefined) return isProduction ? 1 : false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .join(',');
}

export interface Config {
  nodeEnv: 'development' | 'production' | 'test';
  isProduction: boolean;
  port: number;
  /** Interface to bind; undefined = all interfaces (Node default). */
  host: string | undefined;
  /** Express `trust proxy` setting (per-IP rate limits need the real client IP). */
  trustProxy: TrustProxy;
  /** Absolute or relative path of the built client to serve; undefined = default location. */
  clientDist: string | undefined;
  gemini: {
    /** Server-side only. Never send to the client or log it. */
    apiKey: string | undefined;
    model: string;
    /** Backup models, tried in order after `model` fails. */
    fallbackModels: string[];
    /** Abort a Gemini request after this many milliseconds. */
    timeoutMs: number;
    /** Requests per minute to each model. */
    perMinute: number;
  };
  /** Backup AI on Cloudflare Workers AI; null when not configured. Token is server-side only. */
  cloudflare: { accountId: string; apiToken: string; model: string; dailyLimit: number } | null;
  /** Backup text reader on Azure Document Intelligence; null when not configured. */
  microsoft: { endpoint: string; apiKey: string; dailyPages: number } | null;
  /** At least one outside reader is set up. */
  aiConfigured: boolean;
  /** Read notes without AI when Gemini can't (OCR + rules). */
  localFallback: boolean;
  limits: {
    maxFiles: number;
    maxFileBytes: number;
    /** Max size of one file opened via /api/import (an export can carry all its originals). */
    importMaxBytes: number;
    /** Total bytes of one upload request (process files, export originals). */
    maxUploadBytes: number;
    dailyQuota: number;
    /** /api/process per IP per minute. */
    rateLimitPerMin: number;
    /** /api/process per IP per day (successful reads only). */
    aiPerIpPerDay: number;
    importPerMin: number;
    /** html/pdf/docx exports per IP per minute. */
    exportPerMin: number;
    /** zip/jpg (package builds) per IP per minute. */
    buildPerMin: number;
  };
  concurrency: {
    ai: number;
    /** Declared bytes of all uploads being read at once. */
    aiTotalBytes: number;
    /** People waiting for a read. */
    lineMax: number;
    import: number;
    /** Requests to open a file allowed to wait; more → 503 SERVER_BUSY. */
    importQueue: number;
    /** Export builds running at once (= worker threads). */
    export: number;
    /** Export requests allowed to wait for a free builder; more → 503 SERVER_BUSY. */
    exportQueue: number;
    exportTimeoutMs: number;
    exportWorkers: boolean;
  };
  server: { headersTimeoutMs: number; requestTimeoutMs: number };
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Parse and validate configuration from an env-like object. Throws ConfigError on invalid input. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(env)'}: ${issue.message}`)
      .join('\n');
    throw new ConfigError(`Invalid environment configuration:\n${problems}`);
  }
  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    isProduction: e.NODE_ENV === 'production',
    port: e.PORT,
    host: e.HOST,
    trustProxy: parseTrustProxy(e.TRUST_PROXY, e.NODE_ENV === 'production'),
    clientDist: e.CLIENT_DIST,
    gemini: {
      apiKey: e.GEMINI_API_KEY,
      model: e.GEMINI_MODEL,
      fallbackModels: e.GEMINI_FALLBACK_MODELS.filter((m) => m !== e.GEMINI_MODEL),
      timeoutMs: e.AI_TIMEOUT_MS,
      perMinute: e.GEMINI_PER_MINUTE,
    },
    cloudflare:
      e.CLOUDFLARE_ACCOUNT_ID && e.CLOUDFLARE_API_TOKEN
        ? {
            accountId: e.CLOUDFLARE_ACCOUNT_ID,
            apiToken: e.CLOUDFLARE_API_TOKEN,
            model: e.CLOUDFLARE_MODEL,
            dailyLimit: e.CLOUDFLARE_DAILY_LIMIT,
          }
        : null,
    microsoft:
      e.AZURE_DOCUMENT_ENDPOINT && e.AZURE_DOCUMENT_KEY
        ? {
            endpoint: e.AZURE_DOCUMENT_ENDPOINT,
            apiKey: e.AZURE_DOCUMENT_KEY,
            dailyPages: e.AZURE_DOCUMENT_DAILY_PAGES,
          }
        : null,
    aiConfigured: Boolean(
      e.GEMINI_API_KEY ||
      (e.CLOUDFLARE_ACCOUNT_ID && e.CLOUDFLARE_API_TOKEN) ||
      (e.AZURE_DOCUMENT_ENDPOINT && e.AZURE_DOCUMENT_KEY),
    ),
    localFallback: e.LOCAL_FALLBACK === 'true',
    limits: {
      maxFiles: e.MAX_FILES,
      maxFileBytes: e.MAX_FILE_MB * 1024 * 1024,
      importMaxBytes: e.MAX_IMPORT_MB * 1024 * 1024,
      maxUploadBytes: e.MAX_UPLOAD_MB * 1024 * 1024,
      dailyQuota: e.DAILY_QUOTA,
      rateLimitPerMin: e.RATE_LIMIT_PER_MIN,
      aiPerIpPerDay: e.AI_PER_IP_PER_DAY,
      importPerMin: e.RATE_LIMIT_IMPORT_PER_MIN,
      exportPerMin: e.RATE_LIMIT_EXPORT_PER_MIN,
      buildPerMin: e.RATE_LIMIT_BUILD_PER_MIN,
    },
    concurrency: {
      ai: e.AI_CONCURRENCY,
      aiTotalBytes: e.AI_TOTAL_UPLOAD_MB * 1024 * 1024,
      lineMax: e.LINE_MAX,
      import: e.IMPORT_CONCURRENCY,
      importQueue: e.IMPORT_QUEUE,
      export: e.EXPORT_CONCURRENCY,
      exportQueue: e.EXPORT_QUEUE,
      exportTimeoutMs: e.EXPORT_TIMEOUT_MS,
      exportWorkers: e.EXPORT_WORKERS === 'true',
    },
    server: { headersTimeoutMs: e.HEADERS_TIMEOUT_MS, requestTimeoutMs: e.REQUEST_TIMEOUT_MS },
  };
}
