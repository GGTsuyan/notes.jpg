import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { HttpError } from '../src/errors.js';
import { createErrorHandler, notFoundHandler } from '../src/middleware/errors.js';
import { silentLogger, testConfig } from './helpers.js';

function appWithThrowingRoutes(isProduction: boolean) {
  const app = express();
  app.use(express.json());
  app.get('/boom', () => {
    throw new Error('database password is hunter2');
  });
  app.get('/teapot', () => {
    throw new HttpError(503, 'AI_NOT_CONFIGURED', 'AI is not configured.');
  });
  app.get('/zod', () => {
    z.object({ a: z.string() }).parse({ a: 1 });
  });
  app.use(notFoundHandler);
  app.use(createErrorHandler({ isProduction, logger: silentLogger }));
  return app;
}

describe('404 handler', () => {
  it('returns a JSON 404 for unknown API routes', async () => {
    const app = createApp({ config: testConfig(), logger: silentLogger });
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(typeof res.body.error.message).toBe('string');
  });

  it('returns a JSON 404 for unknown non-API routes', async () => {
    const app = createApp({ config: testConfig(), logger: silentLogger });
    const res = await request(app).post('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('error handler', () => {
  it('maps malformed JSON bodies to 400 BAD_REQUEST', async () => {
    const app = createApp({ config: testConfig(), logger: silentLogger });
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: 'BAD_REQUEST', message: 'Request body is not valid JSON.' },
    });
  });

  it('maps HttpError to its status and code', async () => {
    const res = await request(appWithThrowingRoutes(true)).get('/teapot');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      error: { code: 'AI_NOT_CONFIGURED', message: 'AI is not configured.' },
    });
  });

  it('maps ZodError to 400 VALIDATION_ERROR with issue details', async () => {
    const res = await request(appWithThrowingRoutes(true)).get('/zod');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toBe('a');
  });

  it('hides internal error messages and stacks in production', async () => {
    const res = await request(appWithThrowingRoutes(true)).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' },
    });
    expect(res.text).not.toContain('hunter2');
    expect(res.text).not.toContain('at ');
  });

  it('includes the error message (but no stack) outside production', async () => {
    const res = await request(appWithThrowingRoutes(false)).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body.error.message).toBe('database password is hunter2');
    expect(res.body.error.stack).toBeUndefined();
  });
});
