import { z } from 'zod';

/**
 * Zod 4 compiles object parsers with `new Function` when it detects that eval is allowed — and
 * the detection itself (`new Function("")`) is a CSP violation under `script-src 'self'`
 * (Firefox reports it). The decision is taken when a schema is CREATED, so this module is
 * imported first by every module that builds schemas: in a browser (the SPA runs under the strict
 * CSP, D82) Zod is switched to its jitless mode before any schema exists. Results are identical.
 * The server keeps the JIT (no CSP there).
 */
export function enableCspSafeValidation(): void {
  z.config({ jitless: true });
}

if ('document' in globalThis) enableCspSafeValidation();
