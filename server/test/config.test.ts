import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('applies defaults for an empty environment', () => {
    const config = loadConfig({});
    expect(config.port).toBe(3001);
    expect(config.nodeEnv).toBe('development');
    expect(config.gemini.apiKey).toBeUndefined();
    expect(config.gemini.model).toBe('gemini-3.5-flash-lite');
    expect(config.limits.maxFiles).toBe(10);
    expect(config.limits.maxFileBytes).toBe(10 * 1024 * 1024);
  });

  it('treats a blank GEMINI_API_KEY as not configured', () => {
    expect(loadConfig({ GEMINI_API_KEY: '   ' }).gemini.apiKey).toBeUndefined();
  });

  it('parses provided values', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      GEMINI_API_KEY: 'k',
      GEMINI_MODEL: 'gemini-x',
      MAX_FILES: '5',
      MAX_FILE_MB: '2',
      DAILY_QUOTA: '50',
      RATE_LIMIT_PER_MIN: '7',
      AI_TIMEOUT_MS: '30000',
      MAX_IMPORT_MB: '12',
    });
    expect(config.isProduction).toBe(true);
    expect(config.port).toBe(8080);
    expect(config.gemini).toEqual({
      apiKey: 'k',
      model: 'gemini-x',
      fallbackModels: ['gemini-3.6-flash', 'gemini-3.1-flash-lite'],
      timeoutMs: 30_000,
      perMinute: 12,
    });
    expect(config.localFallback).toBe(true);
    expect(config.limits).toMatchObject({
      maxFiles: 5,
      maxFileBytes: 2 * 1024 * 1024,
      importMaxBytes: 12 * 1024 * 1024,
      dailyQuota: 50,
      rateLimitPerMin: 7,
    });
    expect(config.trustProxy).toBe(1);
  });

  it('has separate rate-limit budgets and concurrency caps with sane defaults', () => {
    const c = loadConfig({});
    expect(c.limits).toMatchObject({
      maxUploadBytes: 50 * 1024 * 1024,
      rateLimitPerMin: 40,
      aiPerIpPerDay: 60,
      importPerMin: 10,
      exportPerMin: 30,
      buildPerMin: 10,
    });
    expect(c.concurrency).toEqual({
      ai: 6,
      aiTotalBytes: 100 * 1024 * 1024,
      lineMax: 200,
      import: 2,
      importQueue: 20,
      export: 1,
      exportQueue: 20,
      exportTimeoutMs: 60_000,
      exportWorkers: true,
    });
    expect(c.server).toEqual({ headersTimeoutMs: 20_000, requestTimeoutMs: 900_000 });
    expect(c.trustProxy).toBe(false);
    expect(loadConfig({ EXPORT_WORKERS: 'false' }).concurrency.exportWorkers).toBe(false);
  });

  it('parses TRUST_PROXY', () => {
    expect(loadConfig({ TRUST_PROXY: 'true' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: 'false', NODE_ENV: 'production' }).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: '2' }).trustProxy).toBe(2);
    expect(loadConfig({ TRUST_PROXY: 'loopback, 10.0.0.0/8' }).trustProxy).toBe(
      'loopback,10.0.0.0/8',
    );
    expect(() => loadConfig({ TRUST_PROXY: '<script>' })).toThrow(ConfigError);
  });

  it('rejects invalid values with a ConfigError', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(ConfigError);
    expect(() => loadConfig({ MAX_FILES: '0' })).toThrow(ConfigError);
    expect(() => loadConfig({ NODE_ENV: 'staging' })).toThrow(ConfigError);
  });
});

describe('HOST', () => {
  it('is unset by default and can be set (0.0.0.0 in the Docker image)', () => {
    expect(loadConfig({}).host).toBeUndefined();
    expect(loadConfig({ HOST: '0.0.0.0' }).host).toBe('0.0.0.0');
    expect(loadConfig({ HOST: ' ' }).host).toBeUndefined();
  });

  it('reads backup models and the local fallback switch', () => {
    const c = loadConfig({
      GEMINI_MODEL: 'm1',
      GEMINI_FALLBACK_MODELS: ' m1, m2 ,m3 ',
      LOCAL_FALLBACK: 'false',
    });
    expect(c.gemini.fallbackModels).toEqual(['m2', 'm3']); // the main model is never repeated
    expect(c.localFallback).toBe(false);
    expect(loadConfig({ GEMINI_FALLBACK_MODELS: '' }).gemini.fallbackModels).toEqual([]);
    expect(() => loadConfig({ GEMINI_FALLBACK_MODELS: 'bad model!' })).toThrow(/plain model ids/);
  });
});
