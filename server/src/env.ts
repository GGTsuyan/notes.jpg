import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

/** Repo root (…/server/src or …/server/dist → two levels up). */
export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** The server package folder (a key saved next to server/package.json is found too). */
export const SERVER_DIR = fileURLToPath(new URL('../', import.meta.url));

/** Set to "1" to skip .env.local/.env entirely (tests and CI that must never see a real key). */
export const SKIP_ENV_FILES_VAR = 'NOTES_JPG_SKIP_ENV_FILES';

/**
 * Loads `.env.local` then `.env` from each of `dirs` (default: repo root, then server/) into
 * `target` (default process.env).
 * Precedence: variables already in the real environment (even if empty) > .env.local > .env,
 * and earlier directories win over later ones.
 * Returns the paths that were read. Never logs values.
 */
export function loadEnvFiles(
  dirs: readonly string[] = [REPO_ROOT, SERVER_DIR],
  target: NodeJS.ProcessEnv = process.env,
): string[] {
  if (target[SKIP_ENV_FILES_VAR] === '1') return [];
  const loaded: string[] = [];
  for (const name of ['.env.local', '.env']) {
    for (const dir of dirs) {
      const file = path.join(dir, name);
      if (!existsSync(file)) continue;
      const parsed = parseEnv(readFileSync(file, 'utf8'));
      for (const [key, value] of Object.entries(parsed)) {
        if (target[key] === undefined) target[key] = value;
      }
      loaded.push(file);
    }
  }
  return loaded;
}
