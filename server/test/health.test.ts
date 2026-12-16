import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { HealthResponseSchema } from '@notes-jpg/shared';
import { createApp } from '../src/app.js';
import { silentLogger, testConfig } from './helpers.js';

describe('GET /api/health', () => {
  it('returns ok with aiConfigured=false when no key is set', async () => {
    const app = createApp({ config: testConfig(), version: '1.2.3', logger: silentLogger });
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({ status: 'ok', aiConfigured: false, version: '1.2.3' });
    expect(HealthResponseSchema.safeParse(res.body).success).toBe(true);
  });

  it('reports aiConfigured=true when a key is set, without leaking the key', async () => {
    const app = createApp({
      config: testConfig({ GEMINI_API_KEY: 'secret-test-key' }),
      logger: silentLogger,
    });
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.aiConfigured).toBe(true);
    expect(typeof res.body.version).toBe('string');
    expect(JSON.stringify(res.body)).not.toContain('secret-test-key');
  });

  it('does not send the x-powered-by header', async () => {
    const app = createApp({ config: testConfig(), logger: silentLogger });
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
