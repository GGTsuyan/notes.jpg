# notes.jpg

**Your notes. Different ways to study.**

Upload photos of handwritten notes, screenshots, scans or PDFs. notes.jpg reads them (one Gemini
Flash-Lite request per upload session), lets you review and edit the structured result, and generates
portable study files. No account needed; the file is the product.

## The flagship: one `notes.jpg` file, four formats

The main download is a single file, e.g. `biology-notes.jpg`. It is **at the same time** a real JPEG,
an HTML page, a PDF and a ZIP archive — the bytes are valid in all four formats, so you switch format
by **renaming the extension**. Nothing is converted.

| Rename to | You get |
|---|---|
| `.jpg` (as downloaded) | A cover card: title, subject, topics, counts, “Rename to .html · .pdf · .zip” |
| `.html` | The interactive study guide (summary, flashcards, quiz, mind map) — works offline |
| `.pdf` | The printable reviewer |
| `.zip` | Everything: `study-guide.html`, `reviewer.pdf`, `notes.docx`, `study-data.json`, `flashcards.csv`, `quiz.csv`, `README.txt`, `originals/` |

On Windows, turn on **File name extensions** in File Explorer's View menu to change the ending
(Windows 11: View › Show › File name extensions). On a Mac use Get Info › Name & Extension.

How it works (details in `server/src/exports/polyglot.ts` and DECISIONS D43–D52, D65–D69): the JPEG
starts with a COM segment holding `<!DOCTYPE html><html><head><meta charset="utf-8"><!--` and the
`%PDF-1.7` header; image viewers stop at the JPEG's end marker; the HTML app follows the image inside
`-->` … `<!--`; then the PDF objects; then the ZIP entries; the ZIP's end-of-central-directory comment
holds the PDF cross-reference table, so both PDF and ZIP readers find their index at the end of the
file. Every file is verified (`verifyNotesJpg`) before it is sent, and no HTML comment terminator
(`-->`) may appear inside the binary parts (they are re-encoded when one would). Verified on this
machine with sharp, Windows GDI+, Chromium/Edge/Chrome, Edge's and Chrome's PDF viewers, pdf.js,
pdf-lib, Python zipfile, .NET ZipFile, tar.exe and Windows Explorer — see `npm run test:polyglot` and
PROGRESS.md for the exact matrix (Adobe Reader, macOS Preview/Archive Utility and phones are not yet
verified). Separate `.html`, `.pdf`, `.docx`, `.zip` downloads remain available.

**Reopen and extend.** “Open a notes.jpg file” on the home page (or dropping a notes.jpg, `.html`, `.zip` or
`study-data.json` export on the upload area) restores the editor from the file's embedded study data — no AI,
no quota, nothing executed — together with the original page photos it carries. “Add pages” on the review
screen reads ONLY the new photos/PDFs (one AI request) and merges them in: existing pages and edits stay as
they are, ids are renumbered, obvious duplicates (same term / card front / question) are skipped and limits
are reported. The next export is named `<name>-v2.jpg` (then `-v3`…), so the original file is never overwritten.

## Study companion

Besides exporting, the app has a **Study** screen for practising with your notes right in the browser:

- **Flashcards** — flip a card, then mark it **Know it** or **Still learning**. Cards you know come back
  later and later (1 day, then 3, 7, 14 and 30 days); cards you are still learning come back first.
  Study everything, only what is due, or only the cards you are still learning.
- **Quiz** — answer the questions, see the correct answer and explanation, get a score, and retake
  only the questions you got wrong.
- **Progress** — best and latest quiz score, cards still learning, recent sessions and focus minutes.
  Progress stays in this browser for each set of notes, is never put into exported files, and can be
  reset without touching the notes themselves.
- **Your pages stay with you** — the original photos and PDFs are kept in the browser, so after a reload
  you can still compare each page's text with its photo and include the originals in exports. When you
  open a file while notes are already loaded, you see what it contains before anything is replaced, and
  the previous notes can be recovered.
- **Readable equations** — fields with math show the formatted equation; tap to edit the source.

> Status: early development (Phases 1–8 done: foundation, minimal UI, upload & AI engine, editing, offline HTML study app, PDF/DOCX/CSV/JSON/ZIP exports, notes.jpg polyglot, import & extension). See `PROJECT_PLAN.md` and `PROGRESS.md`.

## Repository layout

```
notes-jpg/              npm workspaces monorepo
  shared/               Zod schemas + TS types (StudyData, API error shape, EXPORT_SCHEMA_VERSION)
  server/               Express 5 + TypeScript API (/api/health, /api/config, /api/process, /api/export/{html,pdf,docx,zip})
  client/               React 19 + Vite + Tailwind CSS v4 + react-router + lucide-react
  docs/                 deployment, privacy, API setup (later phases)
```

## Requirements

- Node.js ≥ 20 (developed on Node 24, npm 11)

## Setup

```bash
npm install
cp .env.example .env.local   # optional; put GEMINI_API_KEY here (git-ignored)
npm run dev               # server on :3001, client on http://localhost:5173
```

The Vite dev server proxies `/api/*` to the API server (`VITE_API_PROXY_TARGET`, default
`http://localhost:3001`).

## Scripts (run from the repo root)

| Script | What it does |
|---|---|
| `npm run dev` | Runs server (`tsx watch`) and client (Vite) concurrently |
| `npm run build` | Builds `shared` (tsc → `shared/dist`), `server` (tsc → `server/dist`), `client` (Vite → `client/dist`) |
| `npm test` | Vitest in `shared`, `server` (supertest) and `client` (jsdom + Testing Library) |
| `npm run lint` | ESLint (flat config) across the whole repo, zero warnings allowed |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `npm run format` / `format:check` | Prettier |
| `npm run test:e2e` | Builds, then runs Playwright against the **production build** served by Express (port 4319, no Gemini key) in Chromium (1280 + 375 px), Firefox and WebKit. `E2E_BROWSERS=chromium` limits browsers. Screenshots → `e2e/screenshots/` (gitignored). First run: `npx playwright install chromium firefox webkit` |
| `npm run check:bundle` | After a build: fails if `client/dist` contains an API key, `GEMINI_API_KEY` or server env access |
| `npm run bench:export -w server` | Times every export step on a normal and a max-size document (inline and in a worker thread) |
| `npm run test:polyglot` | Builds a notes.jpg and opens it with real readers on this machine (see the flagship section); headed Edge/Chrome windows open briefly for the PDF viewer check (`-- --no-headed` skips them) |
| `npm run verify:jpg -w server -- <file>` | Verifies any notes.jpg (all four layers) and prints a JSON report |
| `npm start -w server` | Runs the built server (`node server/dist/index.js`) — requires `npm run build` first |
| `npm run sample:files -w server` | Re-renders `docs/samples/biology-notes.{jpg,html,pdf,docx,zip}` from `biology-notes.json` (`sample:html` is the same script) |
| `npm run smoke:ai -w server` | One **real** Gemini extraction of a generated notes image (uses 1 request of your quota). Skips with a message when `GEMINI_API_KEY` is not set |

## Environment variables

Read by the server only (`server/src/config.ts`, validated with Zod). The server also loads `.env.local`
and `.env` (repo root, then `server/`). Precedence: **real environment > `.env.local` > `.env`**. Set
`NOTES_JPG_SKIP_ENV_FILES=1` to skip the files entirely (the e2e suite and the Docker image do).

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `development` | `development` \| `production` \| `test`. Production hides internal error messages. |
| `PORT` | `3001` | API server port (Docker image: `7860`) |
| `HOST` | *(all interfaces)* | Interface to bind (Docker image: `0.0.0.0`) |
| `GEMINI_API_KEY` | *(blank)* | Google Gemini key, **server-side only**. Blank → AI disabled (`aiConfigured: false`), everything else still works. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model id |
| `GEMINI_FALLBACK_MODELS` | `gemini-3.6-flash,gemini-3.1-flash-lite` | Backup models tried in order when the main one fails (own free quota each); empty = none |
| `CLOUDFLARE_ACCOUNT_ID` | *(blank)* | Cloudflare account id (32 hex chars). With the token below, enables the Cloudflare Workers AI backup after the Gemini models (D93) |
| `CLOUDFLARE_API_TOKEN` | *(blank)* | Cloudflare API token with Workers AI permission, **server-side only** |
| `CLOUDFLARE_MODEL` | `@cf/mistralai/mistral-small-3.1-24b-instruct` | Workers AI vision model used by the backup |
| `CLOUDFLARE_DAILY_LIMIT` | `20` | Backup requests per UTC day, so the free 10,000-neuron allowance isn't exhausted (~300 neurons per 2-page upload, measured 2026-12-17) |
| `AZURE_DOCUMENT_ENDPOINT` | *(blank)* | `https://<name>.cognitiveservices.azure.com`. With the key below, enables the Microsoft text reader after Cloudflare (D98; steps in `docs/DEPLOY-RENDER.md`) |
| `AZURE_DOCUMENT_KEY` | *(blank)* | Azure Document Intelligence key, **server-side only** |
| `AZURE_DOCUMENT_DAILY_PAGES` | `15` | Pages per UTC day sent to Microsoft (the free tier allows 500 a month) |
| `LOCAL_FALLBACK` | `true` | When every model fails or the daily AI quota is used up, read notes without AI (OCR + PDF text); `false` = show the error instead |
| `AI_TIMEOUT_MS` | `90000` | Abort a Gemini request after this long (5000–600000) → 502 `AI_ERROR` |
| `MAX_FILES` | `10` | Max files per processing request (1–50) |
| `MAX_FILE_MB` | `10` | Max size per file in MB (1–50) |
| `MAX_IMPORT_MB` | `40` | Max size of one file opened with “Open a notes.jpg file” (`/api/import`, 1–200) |
| `DAILY_QUOTA` | `200` | Global daily cap on AI processing requests (in memory, resets at UTC midnight) |
| `MAX_UPLOAD_MB` | `50` | Total MB of one `/api/process` upload and of the originals sent with one zip/jpg export (checked before reading) |
| `RATE_LIMIT_PER_MIN` | `40` | Per-IP `/api/process` requests per minute |
| `AI_PER_IP_PER_DAY` | `60` | Per-IP successful `/api/process` reads per day (fair share of `DAILY_QUOTA`) |
| `RATE_LIMIT_IMPORT_PER_MIN` | `10` | Per-IP `/api/import` requests per minute |
| `RATE_LIMIT_EXPORT_PER_MIN` | `30` | Per-IP html/pdf/docx exports per minute |
| `RATE_LIMIT_BUILD_PER_MIN` | `10` | Per-IP zip/jpg (package/notes.jpg) exports per minute |
| `AI_CONCURRENCY` | `6` | Uploads read at once; everybody else waits in line (D108) |
| `AI_TOTAL_UPLOAD_MB` | `25` | Declared MB of all uploads read at once (memory); one upload alone is always accepted |
| `LINE_MAX` | `200` | People who can wait in line; more get 503 `SERVER_BUSY` |
| `GEMINI_PER_MINUTE` | `12` | Requests per minute to each Gemini model; a full model is skipped (D109) |
| `IMPORT_CONCURRENCY` | `2` | `/api/import` requests at once |
| `IMPORT_QUEUE` | `20` | Opened files that may wait (more → 503 `SERVER_BUSY`) |
| `EXPORT_CONCURRENCY` | `1` | Export builds at once = worker threads |
| `EXPORT_QUEUE` | `20` | Export requests that may wait for a builder (more → 503 `SERVER_BUSY`) |
| `EXPORT_TIMEOUT_MS` | `60000` | A build taking longer is stopped → 503 `EXPORT_TIMEOUT` |
| `EXPORT_WORKERS` | `true` | `false` builds on the main thread (not recommended: blocks other requests) |
| `HEADERS_TIMEOUT_MS` / `REQUEST_TIMEOUT_MS` | `20000` / `900000` | Slow-client protection (headers / whole request incl. upload) |
| `TRUST_PROXY` | `1` in production, else `false` | Express `trust proxy`: `true`, `false`, a hop count or addresses (`loopback, 10.0.0.0/8`). Needed for per-IP limits behind a host's proxy |
| `CLIENT_DIST` | `client/dist` | Built client the server serves (skipped if missing) |

All counters (rate limits, daily quota) live in memory: right for one instance; see `docs/SECURITY.md`.

## Gemini API key

1. Open <https://aistudio.google.com/apikey> (sign in with a Google account) and click **Create API key**.
2. Put it in the repo-root `.env.local` (never commit it; `.env.*` is gitignored):
   ```bash
   GEMINI_API_KEY=your-key-here
   ```
3. Restart the server. `GET /api/health` now reports `"aiConfigured": true`.
4. Optional: `npm run smoke:ai -w server` runs one real extraction to check the key and model.

The key is only read by the server and is never sent to the browser or written to logs. The free tier
has daily/per-minute limits; when Google's quota is exhausted `/api/process` answers 429
`QUOTA_EXCEEDED` ("free daily limit reached, try later"). Without a key the rest of the app still works
and processing answers 503 `AI_NOT_CONFIGURED`.

## How `shared` is consumed

`shared` is a workspace package (`@notes-jpg/shared`) whose `package.json` `exports` has three
conditions: `source` → `src/index.ts`, `types` → `dist/index.d.ts`, `default` → `dist/index.js`.

- **Client (Vite) and all Vitest suites** alias `@notes-jpg/shared` to `shared/src/index.ts` — no build needed.
- **Server dev** runs `tsx watch --conditions=source`, so it also uses the TS source (live reload).
- **Typecheck** uses `customConditions: ["source"]` (TS source).
- **Production build** compiles `shared` to `shared/dist` first; the server's `tsconfig.build.json`
  clears `customConditions`, so the built server imports `shared/dist/index.js` at runtime.

## API

- `GET /api/health` → `{ "status": "ok", "aiConfigured": boolean, "version": string }`
- `GET /api/config` → `{ aiConfigured, limits: { maxFiles, maxFileBytes, acceptedTypes } }`
- `POST /api/process` — `multipart/form-data`, field `files` repeated once per file in page order
  (JPG/PNG/PDF, ≤ `MAX_FILES` files, ≤ `MAX_FILE_MB` each, ≤ 50 pages total). Files are checked by
  content (magic bytes), images are auto-rotated, stripped of metadata and resized to ≤ 2000 px JPEG,
  PDFs are sent as-is. One Gemini request per upload; the result is normalised and validated →
  `200 { "data": StudyData }`. Errors: 400 `VALIDATION_ERROR`/`BAD_REQUEST`, 413 `PAYLOAD_TOO_LARGE`,
  415 `UNSUPPORTED_MEDIA_TYPE`, 429 `RATE_LIMITED`/`QUOTA_EXCEEDED`, 502 `AI_ERROR`/`CONTENT_DECLINED`, 503 `AI_NOT_CONFIGURED`.
- `POST /api/export/html` — JSON body = StudyData (strictly validated; 400 `VALIDATION_ERROR`, 413 over 5 MB) →
  `200 text/html` download `<slug>.html`: a single self-contained offline study guide (summary, flashcards, quiz,
  mind map; no network requests, hash-based CSP, progress in localStorage). No AI involved.
- `POST /api/export/pdf` — same body → `application/pdf` `<slug>.pdf`: printable A4 reviewer (Inter font embedded
  and subsetted; classic xref table). `POST /api/export/docx` — same body → Word document `<slug>.docx`.
- `POST /api/export/zip` — JSON body = StudyData, **or** `multipart/form-data` with field `data` (StudyData JSON text)
  plus up to `MAX_FILES` files in `originals` (JPG/PNG/PDF by magic bytes, ≤ `MAX_FILE_MB` each; 415 otherwise) →
  `application/zip` `<slug>.zip`: `study-guide.html`, `reviewer.pdf`, `notes.docx`, `study-data.json`,
  `flashcards.csv`, `quiz.csv`, `README.txt`, `originals/page-N.<ext>`.
- `POST /api/export/jpg` — same body rules as `/export/zip` (JSON, or multipart with `originals`) → `image/jpeg`
  `<slug>.jpg`: the notes.jpg polyglot (JPEG cover + HTML study guide + PDF reviewer + ZIP package incl. originals).
- `POST /api/import` — multipart, exactly one file in field `file` (≤ `MAX_IMPORT_MB`). Reopens a previous export
  **without AI and without quota**: a notes.jpg (under any extension — detected by its bytes), a standalone study
  guide `.html`, a package `.zip` (`study-data.json` at the top or inside one folder) or `study-data.json`. The embedded
  JSON is found by byte search, size-capped, `JSON.parse`d (nothing is executed), its `schemaVersion` checked and
  strictly validated. → `200 { data, source: 'notes-jpg'|'html'|'zip'|'json', originals: [{ name, type, data(base64) }],
  originalsOmitted, notice? }` (originals come from the export's `originals/`; ZIPs are read with entry-count, size,
  ratio, CRC and path checks). Errors: 415 `NOT_AN_EXPORT` (a normal photo/PDF/other file), 422
  `UNSUPPORTED_EXPORT_VERSION` (made with a newer version), 422 `INVALID_EXPORT` (damaged/invalid/unsafe), 413, 429.
  `/api/process` refuses a notes.jpg with 415 `IS_EXPORT` before any AI call.
- Errors are always JSON: `{ "error": { "code": string, "message": string } }` (unknown routes → 404
  `NOT_FOUND`; malformed JSON → 400 `BAD_REQUEST`; no stack traces are ever returned).

## Security

Threat model, headers, limits and residual risks: [`docs/SECURITY.md`](docs/SECURITY.md). The production server
sends a strict CSP (no inline script, no eval), rate-limits every expensive route, builds exports in worker threads
and writes no temp files. `npm audit --omit=dev`: 0 vulnerabilities (2026-12-16).

## Privacy

Uploaded notes are sent to Google's Gemini API for extraction (on the free tier Google's terms allow it to use
submitted content to improve its products and have humans review it, so do not upload sensitive documents).
notes.jpg stores nothing permanently. Details: [`docs/PRIVACY.md`](docs/PRIVACY.md), limits:
[`docs/LIMITATIONS.md`](docs/LIMITATIONS.md); the app has a short version at `/about`.

## Architecture in brief

`shared` (Zod schemas, `StudyData`, merge) is used by `server` (Express 5: upload preparation with sharp, Gemini
provider with bounded retries, export builders in worker threads, import) and `client` (React + Vite SPA). In
production one Node process serves `client/dist` and `/api/*`. A **notes.jpg** is one file that is at once a JPEG
(the cover), an HTML page (a comment inside the JPEG hides the HTML), a PDF (after the HTML layer, offsets
relative to `%PDF-`) and a ZIP (central directory at the end; the PDF's xref lives in the ZIP comment) holding
`study.json`, CSV/DOCX and the original photos. See the flagship section above and DECISIONS D40-D69.

## Deploy ($0 constraint)

- Docker: `docker build -t notes-jpg . && docker run -p 7860:7860 -e GEMINI_API_KEY=... notes-jpg`
  (node:22-bookworm-slim, runs as uid 1000, healthcheck on `/api/health`).
- [`docs/DEPLOY-HUGGINGFACE.md`](docs/DEPLOY-HUGGINGFACE.md): **note: Docker Spaces require a paid plan per HF's
  docs as of 2026-12-16.** Free alternative: [`docs/DEPLOY-RENDER.md`](docs/DEPLOY-RENDER.md) (untested).
- Optional free front: [`docs/DEPLOY-CLOUDFLARE-PAGES.md`](docs/DEPLOY-CLOUDFLARE-PAGES.md).
- `node scripts/prepare-space.mjs` assembles a clean upload folder.
