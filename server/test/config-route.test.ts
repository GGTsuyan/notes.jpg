import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ClientConfigSchema } from '@notes-jpg/shared';
import { createApp } from '../src/app.js';
import { silentLogger, testConfig } from './helpers.js';

describe('GET /api/config', () => {
  it('returns default upload limits and accepted types', async () => {
    const app = createApp({ config: testConfig(), logger: silentLogger });
    const res = await request(app).get('/api/config');
    expect(res.status).toBe(200);
    expect(ClientConfigSchema.safeParse(res.body).success).toBe(true);
    expect(res.body).toEqual({
      aiConfigured: false,
      limits: {
        maxFiles: 10,
        maxFileBytes: 10 * 1024 * 1024,
        maxImportBytes: 40 * 1024 * 1024,
        acceptedTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      },
    });
  });

  it('reflects env limits and never leaks the API key', async () => {
    const app = createApp({
      config: testConfig({ MAX_FILES: '3', MAX_FILE_MB: '2', GEMINI_API_KEY: 'secret-test-key' }),
      logger: silentLogger,
    });
    const res = await request(app).get('/api/config');
    expect(res.body.aiConfigured).toBe(true);
    expect(res.body.limits.maxFiles).toBe(3);
    expect(res.body.limits.maxFileBytes).toBe(2 * 1024 * 1024);
    expect(JSON.stringify(res.body)).not.toContain('secret-test-key');
  });
});
