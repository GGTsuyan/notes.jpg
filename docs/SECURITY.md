# notes.jpg — threat model (Phase 9, 2026-12-16)

Scope: the web app (React SPA + Express API, one process, no database, no accounts) and the files
it produces — above all the polyglot `notes.jpg` (JPEG + HTML + PDF + ZIP in one file). Decisions are
in DECISIONS.md (D7, D11, D43–D56, D65–D75, D76–D84).

## Assets

| Asset | Why it matters |
|---|---|
| `GEMINI_API_KEY` | Billing/quota of the operator's Google account. Server-side only. |
| Free-tier AI quota (`DAILY_QUOTA`) and the host's CPU/RAM (free tiers: ~512 MB) | Exhausting either takes the service down for everyone. |
| Students' uploaded pages and study data | Personal notes; never stored server-side (memory only, discarded after the response). |
| The integrity of exported files | People open them on their own computers, often by renaming them, and share them. |
| The SPA origin | Anything running there could call the API as the user (no auth, but rate budgets). |

## Trust boundaries

1. Browser → API (`/api/process`, `/api/import`, `/api/export/*`): everything is untrusted.
2. API → Gemini: the AI's answer is untrusted (it read untrusted images).
3. Exported file → the student's machine, opened via `file://` in any browser, PDF viewer or ZIP tool.
4. A file someone else made → `/api/import` (reopening "a notes.jpg" can be any file at all).

## Threats and mitigations

### API abuse and resource exhaustion
| Threat | Mitigation | Test |
|---|---|---|
| Draining the AI quota | Global `DAILY_QUOTA` (429 `QUOTA_EXCEEDED`, `Retry-After` until UTC midnight); per-IP `RATE_LIMIT_PER_MIN` (40) and per-IP `AI_PER_IP_PER_DAY` (60, successful reads only); quota and key checked **before** the upload is read; notes.jpg uploads refused before AI (415 `IS_EXPORT`); import router has no provider/quota by construction | `limits.test.ts`, `process-route.test.ts`, `import.test.ts` |
| CPU exhaustion via exports (a max-size notes.jpg is ~8 s of CPU) | Separate per-IP budgets: html/pdf/docx `RATE_LIMIT_EXPORT_PER_MIN` (30), zip/jpg `RATE_LIMIT_BUILD_PER_MIN` (10); builds run in worker threads (`EXPORT_CONCURRENCY`, default 1) with a bounded queue (`EXPORT_QUEUE` 20 → 503 `SERVER_BUSY` + `Retry-After`), a per-build timeout (`EXPORT_TIMEOUT_MS`, worker terminated → 503 `EXPORT_TIMEOUT`) and cancellation when the client disconnects | `limits.test.ts` (health stays < 1 s during a max-size build) |
| Memory exhaustion (several 50 MB uploads at once) | Multer memory storage with per-file, count, field, part and header limits on every route; declared `Content-Length` checked before reading (413); total originals per export ≤ `MAX_UPLOAD_MB`; concurrency gates taken **before** the body is read (`AI_CONCURRENCY` 6 and 25 MB together, imports 2+20, exports 1+20); worker heap capped (384 MB, an OOM fails only that build → 413); buffers dropped in `finally` | `limits.test.ts` |
| Filling the waiting line (D108) | Random ids kept in memory only, nothing about the notes; joining is rate limited per network, one network can hold a limited number of places, 200 people at most, an unused turn ends after 20 s, a silent place after 2 min; photos are only accepted on the turn | `queue.test.ts` |
| Slow clients (slowloris-style) | `headersTimeout` 20 s, `requestTimeout` 900 s, socket idle timeout (AI/export timeout + 30 s; 2 × AI timeout + 120 s on `/api/process` once the upload has arrived, D96), `keepAliveTimeout` 5 s, `maxHeadersCount` 100 | `limits.test.ts` |
| Spoofed IPs dodging per-IP limits | `TRUST_PROXY` (default 1 hop in production, off otherwise); `X-Forwarded-For` is ignored unless trusted | `limits.test.ts` |
| Zip bombs / hostile archives on import | `listZipSafe`/`extractZipEntrySafe`: bounded entries, names, ratios, declared sizes, `maxOutputLength` on inflate, CRC check; only `study-data.json` and `originals/*` are ever inflated (D71) | `import.test.ts` |

### Injection and data handling
| Threat | Mitigation |
|---|---|
| Malformed / hostile request bodies | Every route validates with Zod (strict `StudyDataSchema`, length limits on every string and collection); config validated at startup |
| Reflected markup in error messages | Error bodies are JSON (`nosniff`); the 404 no longer echoes the path; file names pass `displayName` (path parts, control and bidi-override characters stripped, `<`/`>` replaced, 120 chars); upstream AI errors are mapped to fixed messages; production 500s are generic |
| Header injection via file names | `Content-Disposition` built from `slugify(title)` (ASCII `[a-z0-9-]`) with an RFC 5987 `filename*`; quotes/backslashes/non-ASCII replaced in the plain `filename` |
| XSS in the SPA | React text rendering only (no `dangerouslySetInnerHTML` anywhere — grep-checked); strict CSP (below) as a second wall |
| XSS in the exported HTML | All data rendered with `textContent`; embedded JSON escapes `<`, `>`, `&`, U+2028/9 (D11); inline script/style allowed only by SHA-256 hash; `default-src 'none'` |
| CSV formula injection | `guardFormula` prefixes `=`, `+`, `-`, `@`, tab, CR cells with `'` |
| DOCX/PDF injection | `xmlSafe` for DOCX; PDF document info written as UTF-16 hex strings in the polyglot; text drawn by pdfkit, never interpreted |
| Secrets in logs or the client | Gemini errors are redacted (`redact`), logs contain counts and timings only (never file contents or study text); the client bundle is checked by `npm run check:bundle` (no key, no `GEMINI_API_KEY`, no server env access); `/api/config` and `/api/health` expose only booleans and limits |
| Temp files left behind | None are written: multer memory storage, PDF/DOCX/ZIP/JPEG built in memory, sharp works on buffers. A test points `TMP/TEMP/TMPDIR` at an empty folder and runs every route; it stays empty (so no startup sweep is needed; D7 still applies if temp files are ever added) |

### Browser security headers (production server)
`helmet` + `Permissions-Policy` on every response:
`Content-Security-Policy: default-src 'self'; script-src 'self'; script-src-attr 'none'; style-src 'self'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
`Cross-Origin-Opener-Policy` / `-Resource-Policy: same-origin`, HSTS (effective once served over HTTPS),
`Permissions-Policy: camera=(), microphone=(), geolocation=(), …`. pdf.js 6 uses no eval and runs with
`useWasm: false`, so it needs neither `unsafe-eval` nor `wasm-unsafe-eval`; Zod is switched to its jitless mode in
browsers before any schema is built (its eval probe was a CSP violation in Firefox). Verified in Chromium, Firefox and WebKit:
zero CSP violations across upload, PDF thumbnails, processing, review, export and import (`e2e/production.spec.ts`).

### Polyglot-specific risks
| Risk | Mitigation | Residual |
|---|---|---|
| The exported HTML runs from `file://` with the user's privileges | It contains one inline script and one inline style, both allowed by hash; no network (`default-src 'none'`, `connect-src 'none'`); data shown via `textContent`; progress kept in `localStorage` only | `file://` origins differ between browsers (Firefox treats each file as unique; Chromium shares one origin for all `file://` pages, so another local HTML file could read the guide's progress in `localStorage` — progress only, no secrets) |
| The CSP can't be a normal `<meta>` in the polyglot (the JPEG bytes before the doctype push the parser into `<body>`, where a CSP meta is ignored) | The app's first statement installs `<meta http-equiv="Content-Security-Policy">` in `<head>` at runtime from `<meta name="notesjpg-csp">` (D52). Verified to block stray `<script>`, `on*=` and `style=` in Chromium, and the renamed notes.jpg passes the same offline suite in Firefox and WebKit | Anything parsed *before* that script runs is not covered |
| Stray markup in binary bytes (a `-->` in JPEG/PDF/ZIP bytes would turn binary into live HTML; the **preload scanner** can fetch e.g. an `<img src>` in such markup before any script or runtime CSP exists — Phase 5 finding) | By construction there is no `-->`/`--!>` anywhere in the JPEG scan data or after the final `<!--` (cover re-encoded, PDF streams re-deflated, ZIP entries re-encoded, bounded retries, then refuse to export) and `verifyNotesJpg` re-checks every file before it is sent (D65, D69); CSS hides and `scrub()` removes anything outside the app root (D53) | A third party can hand-craft a hostile "notes.jpg"; our verifier is not on the victim's machine. Treat notes.jpg files from strangers like any HTML file from strangers |
| Firefox reports "byte stream was erroneous according to the character encoding" for the renamed file | Cosmetic: the invalid bytes are inside HTML comments; the visible text is valid UTF-8 | Console message only |
| Reopening runs a stranger's file | `/api/import` detects the type by bytes, extracts `study-data.json`/embedded JSON **as text** (never executes HTML/JS, never renders the PDF), validates it with the strict Zod schema; originals are re-checked by magic bytes and size; the client re-validates and renders only as React text | Imported originals (JPEG/PNG/PDF) are shown as images / pdf.js thumbnails like any upload |
| Chat apps recompress images | Users are told to send the file as a document | Recompressed copies lose the HTML/PDF/ZIP layers (no security impact) |

## Residual risks (accepted, documented)

1. **Counters are per process.** Rate limits, the per-IP daily cap and the global daily quota live in memory: a
   restart resets them and two instances don't share them. Correct for the intended single free-tier
   instance. For several instances pass a shared `express-rate-limit` `Store` via `AppDeps.rateLimitStore` and
   back `DailyQuota` with the same store (interface ready; not implemented).
2. **Per-IP limits and shared networks.** Everybody behind one NAT shares one budget (40 reads/min,
   60/day by default). Tune `RATE_LIMIT_PER_MIN` / `AI_PER_IP_PER_DAY` for the deployment.
3. **No authentication.** Anyone who can reach the server can use its quota within the limits above.
4. **Uploads go to Google.** Content is sent to the Gemini API; on the free tier Google may use it to improve
   its products (see docs/PRIVACY.md, Phase 10). The UI says so on the home page.
5. **Local `file://` storage**, hand-crafted hostile polyglots and pre-script parsing (above).
6. **`/api/import` parses up to `MAX_IMPORT_MB` (40 MB) on the main thread** (bounded, ~100 ms) and returns
   originals as base64 JSON (≤ 30 MB raw); limited by `IMPORT_CONCURRENCY` and its own rate limit.
7. **Source maps** for the client are published with the build (no secrets in them — checked by
   `check:bundle`); remove `build.sourcemap` if that is unwanted.

## Dependency audit
`npm audit --omit=dev` (2026-12-16): **0 vulnerabilities**. Re-run before every deployment.
