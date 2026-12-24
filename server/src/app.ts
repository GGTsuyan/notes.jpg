import express, { type Express } from 'express';
import { CloudflareProvider } from './ai/cloudflare.js';
import { FallbackProvider, type ChainLink } from './ai/fallback.js';
import { GeminiProvider } from './ai/gemini.js';
import { LocalReader } from './ai/local/index.js';
import { MicrosoftProvider } from './ai/microsoft.js';
import { AiOutputError, normalizeStudyData } from './ai/normalize.js';
import { AiProviderError, type AiProvider } from './ai/provider.js';
import { ModelPace, PACE_WAIT_MS, PaceGroup } from './ai/pace.js';
import type { Config } from './config.js';
import { createErrorHandler, notFoundHandler, type Logger } from './middleware/errors.js';
import { InlineRunner, WorkerPool, type ExportRunner } from './exports/runner.js';
import {
  ConcurrencyGate,
  createRateLimiter,
  type RateLimitStoreFactory,
} from './middleware/limits.js';
import { WaitingLine } from './queue.js';
import { DailyQuota } from './quota.js';
import { configRouter } from './routes/config.js';
import { exportRouter } from './routes/export.js';
import { healthRouter } from './routes/health.js';
import { importRouter } from './routes/import.js';
import { processRouter } from './routes/process.js';
import { textRouter } from './routes/text.js';
import { clientRouter, defaultClientDist, securityHeaders } from './security.js';
import { readServerVersion } from './version.js';

const WAITING_EXPORTS = /^\/api\/export\/(?:pdf|docx|zip|jpg)\/?$/i;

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

/** One model of the chain with its own allowance per minute (D109). */
interface PacedModel {
  provider: AiProvider;
  pace: ModelPace;
}

/** The Gemini models from config, in order. One set per app: the counts are shared by all reads. */
export function createGeminiModels(config: Config): PacedModel[] {
  const { apiKey, model, fallbackModels, timeoutMs, perMinute } = config.gemini;
  if (!apiKey) return [];
  return [model, ...fallbackModels].map((m) => {
    const pace = new ModelPace(perMinute);
    const gemini = new GeminiProvider({
      apiKey,
      model: m,
      timeoutMs,
      mayRequest: () => pace.take(),
      onLimit: (ms) => pace.rest(ms),
    });
    return { pace, provider: usable(gemini) };
  });
}

/**
 * The models in order, each passed over while its minute is full or it asked to be left alone.
 * When all of them are only full, a last link waits for the next free request, as the readers after
 * it are slower or have a small daily allowance.
 */
export function pacedLinks(
  models: readonly PacedModel[],
  sleep: (ms: number, signal?: AbortSignal) => Promise<void> = abortableSleep,
): ChainLink[] {
  if (models.length === 0) return [];
  const group = new PaceGroup(models.map((m) => m.pace));
  const links: ChainLink[] = models.map(({ provider, pace }) => ({
    provider,
    remote: true,
    family: 'gemini',
    skip: () =>
      pace.room() > 0
        ? null
        : new AiProviderError(
            pace.resting ? 'quota' : 'busy',
            pace.resting ? 'limit reached a moment ago' : 'no requests left this minute',
          ),
  }));
  const patient: AiProvider = {
    name: 'gemini-next-minute',
    async extract(input, options = {}) {
      const deadline = performance.now() + PACE_WAIT_MS;
      for (;;) {
        const free = models.find((m) => m.pace.room() > 0);
        if (free) return free.provider.extract(input, options);
        const wait = Math.max(50, group.opensInMs(1));
        if (performance.now() + wait > deadline) {
          throw new AiProviderError('busy', 'no requests left this minute');
        }
        await sleep(wait, options.signal);
      }
    },
  };
  links.push({
    provider: patient,
    remote: true,
    family: 'gemini',
    skip: () =>
      group.room() === 0 && group.opensInMs(1) <= PACE_WAIT_MS
        ? null
        : new AiProviderError('busy', 'nothing to wait for'),
  });
  return links;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const left = () => {
      clearTimeout(timer);
      reject(new AiProviderError('aborted', 'Client disconnected'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', left);
      resolve();
    }, ms);
    if (signal?.aborted) left();
    else signal?.addEventListener('abort', left, { once: true });
  });
}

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
  models: readonly PacedModel[] = createGeminiModels(config),
): AiProvider | null {
  const { timeoutMs } = config.gemini;
  const chain = pacedLinks(models);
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
  const models = own ? createGeminiModels(config) : [];
  const provider =
    deps.aiProvider === undefined
      ? createDefaultProvider(config, local, chainLogger, backups, models)
      : deps.aiProvider;
  const afterQuota = createAfterQuotaProvider(config, backups, local, chainLogger);
  const app = express();

  app.disable('x-powered-by');
  // Per-IP limits need the real client address: TRUST_PROXY (default 1 hop in production).
  app.set('trust proxy', config.trustProxy);

  app.use(securityHeaders());
  // Not for the files that wait for a free builder: their router reads the body after the wait.
  const json = express.json({ limit: JSON_BODY_LIMIT });
  app.use((req, res, next) => (WAITING_EXPORTS.test(req.path) ? next() : json(req, res, next)));

  const store = deps.rateLimitStore;
  const exportRunner = deps.exportRunner ?? createExportRunner(config);
  const exportGate = new ConcurrencyGate({
    name: 'export',
    max: config.concurrency.export,
    maxQueue: config.concurrency.exportQueue,
    retryAfterSeconds: 15,
    message: 'Several files are being made right now. Please try again in a few seconds.',
  });
  const quota = deps.quota ?? new DailyQuota(config.limits.dailyQuota, now);
  const pace = new PaceGroup(models.map((m) => m.pace));
  // Once the day's reads are used up, Gemini isn't asked, so its minutes don't matter either.
  const paced = () => models.length > 0 && quota.remaining() > 0;
  const line = new WaitingLine({
    slots: config.concurrency.ai,
    maxBytes: config.concurrency.aiTotalBytes,
    maxWaiting: config.concurrency.lineMax,
    maxPerNetwork: Math.ceil(config.concurrency.lineMax / 2),
    room: () => (paced() ? pace.room() : Infinity),
    opensInMs: (nth) => (paced() ? pace.opensInMs(nth) : 0),
  });

  const api = express.Router();
  api.use(healthRouter(config, deps.version ?? readServerVersion()));
  api.use(configRouter(config));
  api.use(
    processRouter({
      config,
      provider,
      localProvider: provider ? afterQuota : null,
      quota,
      line,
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
