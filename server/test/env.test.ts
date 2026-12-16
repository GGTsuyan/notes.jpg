import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { loadEnvFiles } from '../src/env.js';

describe('loadEnvFiles (temp files, never the real ones)', () => {
  let dir: string;
  let dir2: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'notesjpg-env-'));
    dir2 = mkdtempSync(path.join(tmpdir(), 'notesjpg-env2-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(dir2, { recursive: true, force: true });
  });

  it('precedence: real env > .env.local > .env', () => {
    writeFileSync(path.join(dir, '.env'), 'A=from-env\nB=from-env\nC=from-env\nD=only-env\n');
    writeFileSync(path.join(dir, '.env.local'), 'A=from-local\nB=from-local\nE=only-local\n');
    const target: NodeJS.ProcessEnv = { A: 'real' };
    const loaded = loadEnvFiles([dir], target);
    expect(loaded.map((f) => path.basename(f))).toEqual(['.env.local', '.env']);
    expect(target).toMatchObject({
      A: 'real',
      B: 'from-local',
      C: 'from-env',
      D: 'only-env',
      E: 'only-local',
    });
  });

  it('an explicitly empty real variable is not overridden by a file', () => {
    writeFileSync(path.join(dir, '.env.local'), 'GEMINI_API_KEY=fake-test-value\n');
    const target: NodeJS.ProcessEnv = { GEMINI_API_KEY: '' };
    loadEnvFiles([dir], target);
    expect(target.GEMINI_API_KEY).toBe('');
    expect(loadConfig(target).gemini.apiKey).toBeUndefined();
  });

  it('earlier directories win; missing files are fine; quotes and comments parse', () => {
    writeFileSync(path.join(dir, '.env.local'), '# comment\nGEMINI_MODEL="m-one"\n');
    writeFileSync(path.join(dir2, '.env.local'), 'GEMINI_MODEL=m-two\nPORT=4000\n');
    const target: NodeJS.ProcessEnv = {};
    loadEnvFiles([dir, dir2, path.join(dir, 'nope')], target);
    expect(target).toMatchObject({ GEMINI_MODEL: 'm-one', PORT: '4000' });
  });

  it('NOTES_JPG_SKIP_ENV_FILES=1 reads nothing', () => {
    writeFileSync(path.join(dir, '.env.local'), 'GEMINI_API_KEY=fake-test-value\n');
    const target: NodeJS.ProcessEnv = { NOTES_JPG_SKIP_ENV_FILES: '1' };
    expect(loadEnvFiles([dir], target)).toEqual([]);
    expect(target.GEMINI_API_KEY).toBeUndefined();
  });
});
