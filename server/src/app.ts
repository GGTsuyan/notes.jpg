import express, { type Express } from 'express';
import { CloudflareProvider } from './ai/cloudflare.js';
import { FallbackProvider, type ChainLink } from './ai/fallback.js';
import { GeminiProvider } from './ai/gemini.js';
import { LocalReader } from './ai/local/index.js';
import { MicrosoftProvider } from './ai/microsoft.js';
import { AiOutputError, normalizeStudyData } from './ai/normalize.js';
import { AiProviderError, type AiProvider } from './ai/provider.js';
import type { Config } from './config.js';
import { createErrorHandler, notFoundHandler, type Logger } from './middleware/errors.js';
import { InlineRunner, WorkerPool, type ExportRunner } from './exports/runner.js';
import {
  ConcurrencyGate,
  createRateLimiter,
  type RateLimitStoreFactory,
} from './middleware/limits.js';
import { DailyQuota } from './quota.js';
import { configRouter } from './routes/config.js';
import { exportRouter } from './routes/export.js';
import { healthRouter } from './routes/health.js';
import { importRouter } from './routes/import.js';
import { processRouter } from './routes/process.js';
import { textRouter } from './routes/text.js';
import { clientRouter, defaultClientDist, securityHeaders } from './security.js';
import { readServerVersion } from './version.js';

/** Max JSON body size (StudyData exports are posted as JSON). */
export const JSON_BODY_LIMIT = '5mb';

export interface AppDeps {
  config: Config;
  /** Reported by /api/health. Defaults to the server package version. */
  version?: string;
  logger?: Logger;
  /**
   * AI provider for /api/process. Omitted → Gemini when GEMINI_API_KEY is set, otherwise none.
   * `null` forces "not configured". Tests inject a fake provider (D5).
   */
  aiProvider?: AiProvider | null;
  /**
   * No-AI reader used when Gemini can't answer or the daily AI quota is used up. Omitted → the
   * built-in OCR reader when LOCAL_FALLBACK is on and the default provider is used; `null` = none.
   */
  localProvider?: AiProvider | null;
  /** Clock (timestamps in StudyData, daily quota reset). */
  now?: () => Date;
  /** Daily AI quota (tests inject one to assert it is untouched by import). */
  quota?: DailyQuota;
  /**
   * Where export builds run. Default: a worker-thread pool (EXPORT_WORKERS=true, D81) or the
   * main thread. Tests inject `InlineRunner` or a small pool.
   */
  exportRunner?: ExportRunner;
  /**
   * Rate-limit store per policy (default: in-memory, per process — fine for ONE instance).
   * Multi-instance deployments plug a shared store in here (D79).
   */
  rateLimitStore?: RateLimitStoreFactory;
  /** Serve the built client from this folder (default: CLIENT_DIST or <repo>/client/dist; null = never). */
  clientDist?: string | null;
}

/** Things the HTTP server must release on shutdown (worker threads). */
export interface AppResources {
  exportRunner: ExportRunner;
  close(): Promise<void>;
}

/** The app's resources, for `index.ts` and tests (`getAppResources(app).close()`). */
export function getAppResources(app: Express): AppResources {
  return app.locals.resources as AppResources;
}

export function createExportRunner(config: Config): ExportRunner {
  return config.concurrency.exportWorkers
    ? new WorkerPool({
        size: config.concurrency.export,
        timeoutMs: config.concurrency.exportTimeoutMs,
      })
    : new InlineRunner();
}

/** An answer that can't become a study set counts as a failure, so the next reader gets a turn. */
export function usable(provider: AiProvider): AiProvider {
  return {
    name: provider.name,
    async extract(input, options) {
      const raw = await provider.extract(input, options);
      try {
        normalizeStudyData(raw, { pages: input.pages, now: new Date() });
      } catch (err) {
        if (err instanceof AiOutputError) throw new AiProviderError('bad_output', err.message);
        throw err;
      }
      return raw;
    },
  };
}

/** No further outside reader is started once this much of the wait is used (D98). */
const toProvider = (
  chain: ChainLink[],
  logger: { warn(message: string): void },
  remoteBudgetMs: number,
) =>
  chain.length === 0
    ? null
    : chain.length === 1
      ? chain[0]!.provider
      : new FallbackProvider(chain, logger, remoteBudgetMs);

/** The Cloudflare backup from config (one instance, so its daily cap is shared), or null. */
export function createCloudflareProvider(config: Config): AiProvider | null {
  const cf = config.cloudflare;
  return cf
    ? new CloudflareProvider({
        accountId: cf.accountId,
        apiToken: cf.apiToken,
        model: cf.model,
        dailyLimit: cf.dailyLimit,
        timeoutMs: config.gemini.timeoutMs,
      })
    : null;
}

/** The Microsoft backup from config (one instance, so its daily cap is shared), or null. */
export function createMicrosoftProvider(
  config: Config,
  logger?: { warn(message: string): void },
): AiProvider | null {
  return config.microsoft
    ? new MicrosoftProvider({ ...config.microsoft, ...(logger ? { logger } : {}) })
    : null;
}

/** The outside backups that come after Gemini, in order. */
export interface OutsideBackups {
  cloudflare: AiProvider | null;
  microsoft: AiProvider | null;
}

const backupLinks = ({ cloudflare, microsoft }: OutsideBackups): ChainLink[] =>
  [cloudflare, microsoft]
    .filter((provider) => provider !== null)
    .map((provider) => ({ provider: usable(provider), remote: true }));

/**
 * Default provider from config: the main Gemini model, then the backup Gemini models, then
 * Cloudflare (D93), Microsoft (D98) and the local reader. No outside reader → none (→ 503).
 */
export function createDefaultProvider(
  config: Config,
  local: AiProvider | null = null,
  logger: { warn(message: string): void } = console,
  backups: OutsideBackups = {
    cloudflare: createCloudflareProvider(config),
    microsoft: createMicrosoftProvider(config, logger),
  },
): AiProvider | null {
  const { apiKey, model, fallbackModels, timeoutMs } = config.gemini;
  const chain: ChainLink[] = apiKey
    ? [model, ...fallbackModels].map((m) => ({
        provider: usable(new GeminiProvider({ apiKey, model: m, timeoutMs })),
        remote: true,
        family: 'gemini',
      }))
    : [];
  chain.push(...backupLinks(backups));
  if (chain.length === 0) return null;
  if (local) chain.push({ provider: local, remote: false });
  return toProvider(chain, logger, timeoutMs);
}

/** Used once the daily Gemini quota is spent: the outside backups (if any), then the local reader. */
export function createAfterQuotaProvider(
  config: Config,
  backups: OutsideBackups,
  local: AiProvider | null,
  logger: { warn(message: string): void } = console,
): AiProvider | null {
  const chain = backupLinks(backups);
  if (local) chain.push({ provider: local, remote: false });
  return toProvider(chain, logger, config.gemini.timeoutMs);
}

/** Builds the Express app without listening, so tests can drive it with supertest. */
export function createApp(deps: AppDeps): Express {
  const { config } = deps;
  const logger = deps.logger ?? console;
  const now = deps.now ?? (() => new Date());
  const local =
    deps.localProvider !== undefined
      ? deps.localProvider
      : deps.aiProvider === undefined && config.localFallback
        ? new LocalReader(undefined, undefined, { warn: (m) => logger.error(m) })
        : null;
  const chainLogger = { warn: (m: string) => logger.error(m) };
  const own = deps.aiProvider === undefined;
  const backups: OutsideBackups = {
    cloudflare: own ? createCloudflareProvider(config) : null,
    microsoft: own ? createMicrosoftProvider(config, chainLogger) : null,
  };
  const provider =
    deps.aiProvider === undefined
      ? createDefaultProvider(config, local, chainLogger, backups)
      : deps.aiProvider;
  const afterQuota = createAfterQuotaProvider(config, backups, local, chainLogger);
  const app = express();

  app.disable('x-powered-by');
  // Per-IP limits need the real client address: TRUST_PROXY (default 1 hop in production).
  app.set('trust proxy', config.trustProxy);

  app.use(securityHeaders());
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  const store = deps.rateLimitStore;
  const exportRunner = deps.exportRunner ?? createExportRunner(config);
  const exportGate = new ConcurrencyGate({
    name: 'export',
    max: config.concurrency.export,
    maxQueue: config.concurrency.exportQueue,
    retryAfterSeconds: 15,
    message: 'Several files are being made right now. Please try again in a few seconds.',
  });

  const api = express.Router();
  api.use(healthRouter(config, deps.version ?? readServerVersion()));
  api.use(configRouter(config));
  api.use(
    processRouter({
      config,
      provider,
      localProvider: provider ? afterQuota : null,
      quota: deps.quota ?? new DailyQuota(config.limits.dailyQuota, now),
      logger,
      now,
      ...(store ? { rateLimitStore: store } : {}),
    }),
  );
  // No reader, no quota: typed text never leaves this server (D99).
  api.use(textRouter({ config, now, ...(store ? { rateLimitStore: store } : {}) }));
  api.use(
    exportRouter({
      limits: config.limits,
      runner: exportRunner,
      gate: exportGate,
      lightLimiter: createRateLimiter(
        {
          name: 'export-minute',
          windowMs: 60_000,
          limit: config.limits.exportPerMin,
          message: 'Too many files made in a short time. Please wait a minute and try again.',
        },
        store,
      ),
      buildLimiter: createRateLimiter(
        {
          name: 'build-minute',
          windowMs: 60_000,
          limit: config.limits.buildPerMin,
          message: 'Too many files made in a short time. Please wait a minute and try again.',
        },
        store,
      ),
    }),
  );
  // No provider, no quota: reopening an export never touches AI (D70).
  api.use(importRouter({ config, ...(store ? { rateLimitStore: store } : {}) }));
  app.use('/api', api);

  const clientDir =
    deps.clientDist === undefined ? (config.clientDist ?? defaultClientDist()) : deps.clientDist;
  const client = clientDir ? clientRouter(clientDir) : null;
  if (client) app.use(client);

  const resources: AppResources = { exportRunner, close: () => exportRunner.close() };
  app.locals.resources = resources;

  app.use(notFoundHandler);
  app.use(createErrorHandler({ isProduction: config.isProduction, logger }));

  return app;
}
