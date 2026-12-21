# Handoff

## Current state (end of Phase 10)
Phases 1-10 are done. **A live Gemini call has now been made and verified** (model `gemini-3.5-flash-lite`, key from
git-ignored `server/.env.local`; see `docs/LIVE-AI-RESULTS.md`). Added in Phase 10: env-file loading
(`server/src/env.ts`: real env > `.env.local` > `.env`, repo root then `server/`), bounded 503/network retry (D87),
`HOST` env, Dockerfile + `.dockerignore` (built and run locally), `scripts/prepare-space.mjs`,
`functions/api/[[path]].ts` + `wrangler.toml` (optional Cloudflare Pages front, run locally with wrangler), `/about` page,
docs: PRIVACY, LIMITATIONS, DEPLOY-HUGGINGFACE, DEPLOY-RENDER, DEPLOY-CLOUDFLARE-PAGES, LIVE-AI-RESULTS.
Gates (with the real `.env.local` present): typecheck, lint, build, check:bundle pass; unit tests shared 31 / server 206 (+1 skipped) /
client 159; e2e 109 passed, 3 skipped (Chromium 1280+375, Firefox, WebKit, production build); `test:polyglot -- --no-headed` 20 pass / 4 skip.

## What the user must do (nothing here was deployed; no accounts are available to the agent)
1. **Hosting decision.** Hugging Face docs (checked 2026-12-16) say creating a Docker Space needs a paid plan (PRO, $9/month): that breaks the $0
   rule. Check https://huggingface.co/new-space yourself. Free alternative to try: Render free web service from the Dockerfile
   (`docs/DEPLOY-RENDER.md`, untested; 512 MB RAM / 0.1 CPU, sleeps after 15 min; stop if it asks for a card). Or run locally.
2. Put `GEMINI_API_KEY` only in the host's **secret** settings. Never commit it. The key sits in `server/.env.local` (ignored); rotate it if it was ever pasted anywhere.
3. Set `TRUST_PROXY=1` (host proxy) and the smaller limits listed in the deploy guide. Read `docs/PRIVACY.md`: the free Gemini tier may train on / human-review uploads.
4. Optional: Cloudflare Pages front (`docs/DEPLOY-CLOUDFLARE-PAGES.md`).

## Known remaining issues
- Real-world handwriting beyond one photo, true Taglish handwriting, and [unclear] marking on poor photos are untested.
- Gemini returns 503 "high demand" at times; after 2 retries the user sees a "busy, try again" message.
- The Cloudflare proxy's `CF-Connecting-IP` forwarding and free-plan limits are unverified on the real platform; the Dockerfile has not run on a real host.
- Readers not verified: Acrobat, macOS, iOS/Android, LibreOffice (see docs/LIMITATIONS.md).
- Counters (rate limit, quota) are per process and reset on restart/sleep.

## Environment
Windows 10, Node 24.21, npm 11.19, git 2.54. Shells: Git Bash and PowerShell. No GEMINI_API_KEY set.
Playwright 1.66 with Chromium, Firefox (Playwright build 1586) and WebKit 27.2 (build 2405) installed (`npx playwright install chromium firefox webkit`). Python 3 (`python -I`), Windows
`tar.exe`, .NET ZipFile and Microsoft Word 16 (COM) are present and used by server tests (each skipped if missing).

## Files added/changed in Phase 9
- server (new): `src/middleware/limits.ts` (`createRateLimiter(policy, storeFactory)`, `ConcurrencyGate`,
  `limitContentLength`, `secondsUntilUtcMidnight`, types `RateLimitPolicy`/`RateLimitStoreFactory`),
  `src/exports/build.ts` (`buildExport(job)`, `BuildJob`, `BuildFormat`), `src/exports/runner.ts` (`ExportRunner`,
  `InlineRunner`, `WorkerPool`), `src/exports/build-worker.ts` (worker entry), `src/security.ts`
  (`securityHeaders()`, `CONTENT_SECURITY_POLICY`, `PERMISSIONS_POLICY`, `clientRouter(dir)`, `defaultClientDist()`),
  `src/http.ts` (`applyServerTimeouts`), `scripts/bench-export.ts` (`npm run bench:export -w server`),
  `test/limits.test.ts` (23 tests). Dependency: `helmet` 9.
- server (changed): `config.ts` (new env, `parseTrustProxy`, `Config.trustProxy/clientDist/concurrency/server`,
  `limits.maxUploadBytes/aiPerIpPerDay/importPerMin/exportPerMin/buildPerMin`), `app.ts` (helmet, trust proxy, runner,
  gates, limiters, static client; `AppDeps.exportRunner/rateLimitStore/clientDist`; `getAppResources(app).close()`;
  `createExportRunner`), `index.ts` (timeouts, closes the pool), `errors.ts` (`HttpError.headers`),
  `middleware/errors.ts` (headers, AbortError → silent 499, 404 without the path), `routes/{process,import,export}.ts`
  (limiters, gates, size checks; export routes use the runner; originals total check), `upload/prepare.ts`
  (`displayName` strips bidi, replaces `<>`), `exports/pdf.ts` (`applyFastLayout`, `PDF_LAYOUT_FEATURES`),
  `exports/package.ts` (`buildPackageEntries(data, originals, { pdf })`), `exports/polyglot.ts` (PDF rendered once),
  `scripts/polyglot-interop.ts`; tests `config`, `helpers` (`EXPORT_WORKERS=false` by default), `import`,
  `pdf-export` (+fast layout), `polyglot`.
- shared: `src/csp.ts` (Zod jitless in browsers, imported first by `schemas.ts`/`api.ts`), `src/api.ts`
  (+`SERVER_BUSY`, `EXPORT_TIMEOUT`).
- client: `lib/api.ts` (`networkError` offline copy, busy/timeout/5xx mapping for process/export/import),
  `lib/pdf.ts` (`useWasm: false`), `pages/HomePage.tsx` (inline replace-draft confirm, `data-testid=replace-draft`);
  tests `api.test.ts`, `ImportFlow.test.tsx`.
- e2e/config: `playwright.config.ts` (production server on :4319, firefox/webkit projects, `E2E_BROWSERS`),
  `e2e/production.spec.ts` (headers + CSP, core workflow, error states, responsive 3×13 screenshots), `e2e/paths.ts`
  (`isPolyglotEncodingNotice`, `reportsFileRequests`, `guideScreenshot`), browser-aware tweaks in
  `html-export`/`export-html`/`export-jpg`/`import`/`smoke` specs.
- root: `package.json` (`test:e2e` builds first, `check:bundle`), `scripts/check-bundle.mjs`, `eslint.config.js`,
  `.env.example`, README (scripts, env table, Security section), `docs/SECURITY.md`, DECISIONS D76–D84,
  `docs/samples/biology-notes.{jpg,pdf,zip}` regenerated (PDF bytes changed by D78).

## Files added/changed in Phase 8
- shared: `src/merge.ts` (`mergeStudyData(existing, incoming, now)` → `{data, report}`, `freshId`, `normalizeForCompare`,
  `sumCounts`, types `MergeReport`/`MergeCounts`; D72), `src/api.ts` (+error codes `NOT_AN_EXPORT`,
  `UNSUPPORTED_EXPORT_VERSION`, `INVALID_EXPORT`, `IS_EXPORT`; `ImportResponseSchema`, `ImportedOriginalSchema`,
  `IMPORT_SOURCES`; `ClientConfig.limits.maxImportBytes?`), `src/index.ts`; `test/merge.test.ts`.
- server: `src/import/extract.ts` (`importStudyFile(buf, limits)`, `isNotesJpgExport`, `parseExportJson`,
  `DEFAULT_IMPORT_LIMITS`, `NOT_AN_EXPORT_MESSAGE`; D70), `src/routes/import.ts` (`importRouter({config})`, field `file`),
  `src/exports/zip-read.ts` (+`listZipSafe`, `extractZipEntrySafe`, `isSafeEntryName`, `UnsafeZipError`,
  `DEFAULT_SAFE_ZIP_LIMITS`; D71), `src/config.ts` (`MAX_IMPORT_MB` → `limits.importMaxBytes`), `src/app.ts`
  (mounts import router; `AppDeps.quota`), `src/upload/prepare.ts` (415 `IS_EXPORT`), `src/routes/config.ts`
  (`maxImportBytes`); tests `test/import.test.ts`, `config*.test.ts` updated.
- client: `src/lib/exportFiles.ts` (`isNotesJpgBytes/File`, `splitExports`, `OPEN_FILE_ACCEPT`, `exportBaseName`,
  `parseVersionedName`, `SessionOrigin`), `src/lib/mergeSummary.ts` (`describeMerge`), `src/lib/api.ts`
  (`importStudyFile`, `IS_EXPORT` message), `src/state/{reducer,SessionProvider,context,draft}.ts(x)` (`origin`,
  `keptOriginals`, actions `openImported`/`pagesAdded`, API `openExport(file)`/`addPages(files)`, `ORIGIN_STORAGE_KEY`),
  `src/pages/HomePage.tsx` (quiet "Open a notes.jpg file", export routing on drop), `src/pages/AddPagesPage.tsx` (new,
  route `/add-pages`), `src/pages/ReviewPage.tsx` ("opened from", "+ Add pages", arrival notice `data-testid=review-notice`),
  `src/pages/ExportPage.tsx` (`-vN` names, originals = files + kept), `src/App.tsx`; tests `test/ImportFlow.test.tsx`,
  `test/HomePage.test.tsx` updated.
- e2e: `e2e/import.spec.ts` (full reopen → add page → `-v2` flow; html/renamed jpg/photo).
- docs: README (reopen section, `/api/import`, `MAX_IMPORT_MB`), `.env.example`, DECISIONS D70–D75, PROGRESS.

## Files added/changed in Phase 7
- `server/src/exports/cover.ts` — `coverSvg(data)`, `coverContent(data)`, `renderCoverJpeg(data, {quality})`, `renderSvgJpeg(svg, q)`,
  `wrapText`, `COVER_WIDTH/HEIGHT` (fontkit glyph outlines → SVG → sharp; D66).
- `server/src/exports/comment-safe.ts` — `findCommentTerminator`, `hasCommentTerminator`, `fixedHuffmanDeflateRaw`, `cleanZipBody(data, variant)`,
  `cleanZlibStream`, `CommentSafeError` (D65).
- `server/src/exports/polyglot.ts` — `buildNotesJpg(data, originals?, options?)`, `assembleNotesJpg` (→ `{file, stats, report}`),
  `verifyNotesJpg(buf)` → `NotesJpgReport`, **`extractEmbeddedStudyData(buf)`** (no-execute JSON extraction + strict Zod; returns null when the
  marker is absent), `jpegEnd`, `jpegBody`, `comPayload`, `scrubPdfBody`, `PolyglotError`, `NotesJpgVerifyError`; options `maxCoverAttempts`,
  `maxLayoutAttempts`, `pdfXref: 'auto'|'comment'|'before-zip'`, test-only `hooks {cover, pdf, entries}`.
- `server/src/exports/zip-read.ts` — `readZip` moved from `server/test/zip-reader.ts` (that file re-exports it; e2e imports keep working).
- `zip.ts` `ZipOptions.encode(data, index)`; `pdf.ts` `PdfOptions.hexInfo`; `pdf-split.ts` `parseClassicXref(s, xrefOffset, startxrefPos)`
  (balanced trailer-dict scan, returns `trailerEnd`); `docx.ts` deterministic re-pack (D68).
- `server/src/routes/export.ts` — `POST /export/jpg`, shared `readDataAndOriginals(req)` for zip + jpg, `EXPORT_CONTENT_TYPES.jpg = image/jpeg`.
- scripts: `verify-notes-jpg.ts` (`npm run verify:jpg -w server -- <file>`), `polyglot-interop.ts` (`npm run test:polyglot`, typechecked by
  `server/tsconfig.interop.json` with the DOM lib), `render-sample.ts` (+`.jpg`), `render-fixtures.ts` (+`study-jpg.html`, `hostile-jpg.html`).
- tests: `server/test/polyglot.test.ts`, `export-routes.test.ts` (+jpg), `export-helpers.ts` (`maxed()`); client `ExportPage.test.tsx`, `api.test.ts`;
  e2e `export-jpg.spec.ts`, `html-export.spec.ts` (mode `jpg` + pixel comparison), `smoke.spec.ts`.
- client: `lib/api.ts` (`ExportFormat` += `jpg`, multipart for zip|jpg), `pages/ExportPage.tsx` (flagship row, "Or download one format", `RenameHelp`).
- `docs/samples/biology-notes.jpg`; README flagship section; DECISIONS D65–D69.

## Files added/changed in Phase 6
- server deps: `pdfkit` 0.21, `fontkit` 3.1, `docx` 9.16; devDeps `@types/pdfkit`, `pdfjs-dist` 6.5 (tests: legacy build), `saxes` (XML well-formedness).
- `server/assets/fonts/` — `Inter-{Regular,SemiBold,Italic}.ttf` + `OFL.txt` (SIL OFL 1.1). Resolved from `src/exports` and
  `dist/exports` alike (`../../assets/fonts/`), no copy step. Use the same files for the Phase 7 cover (D49).
- `server/src/exports/pdf.ts` — `renderPdf(data, { compress? })`, `pdfSafeText`, `countLostCharacters`, `loadPdfFonts`, `LOST_NOTICE`.
- `server/src/exports/pdf-split.ts` — `splitPdf`, `formatXrefTable`, `formatPdfTail`, `relocatePdf`, `PdfSplitError`, types `SplitPdf`, `XrefEntry`.
- `server/src/exports/docx.ts` — `renderDocx(data)`, `xmlSafe`. `csv.ts` — `flashcardsCsv`, `quizCsv`, `toCsv`, `csvField`,
  `guardFormula`, `CSV_BOM`. `json.ts` — `renderStudyJson`. `zip.ts` — `prepareZip`, `writeZip`, `assertSafeZipName`,
  `dosDateTime`, `ZIP_LIMITS`, `ZipError`. `package.ts` — `buildPackageEntries`, `PACKAGE_FILES`, `readmeText`, `OriginalFile`.
- `server/src/routes/export.ts` — `exportRouter(limits)` (+pdf/docx/zip, multipart originals for zip), `EXPORT_CONTENT_TYPES`,
  `ZIP_DATA_FIELD`/`ZIP_ORIGINALS_FIELD`; `app.ts` passes `config.limits`.
- `server/scripts/render-sample.ts` writes `.html/.pdf/.docx/.zip`; script alias `sample:files`.
- server tests: `export-helpers.ts` (`sample`, `international` (Filipino/emoji/CJK/hostile CSV), `large`, `parseCsv`,
  `assertWellFormedXml`), `zip-reader.ts` (dependency-free strict `readZip`, also used by e2e), `pdf-export.test.ts`,
  `formats.test.ts`, `zip.test.ts` (Python/.NET/tar.exe/Explorer interop), `docx-word.test.ts` + `word-open.ps1` (Word COM), `export-routes.test.ts`.
- client: `lib/api.ts` (`ExportFormat` = html|pdf|docx|zip, `ExportOptions.originals` → multipart for zip, 415 message),
  `pages/ExportPage.tsx` (generic flow, `FORMAT_COPY`, option id `originals` replaces `jpg`, package note); tests updated.
- e2e: `export-formats.spec.ts`; `smoke.spec.ts` (PDF option enabled).
- `docs/samples/biology-notes.{pdf,docx,zip}`; README API section + `sample:files`.

## API for the Phase 7 polyglot assembler — PDF and ZIP layers (Phase 6, use exactly this)
```ts
import { renderPdf } from './exports/pdf.js';
import { splitPdf, formatPdfTail } from './exports/pdf-split.js';
import { prepareZip } from './exports/zip.js';
import { buildPackageEntries, type OriginalFile } from './exports/package.js';

const split = splitPdf(await renderPdf(data));          // throws PdfSplitError if not relocatable
// split: { headerVersion: '1.7', bodyBlock: Buffer, firstObjOffset, xrefOffset, xrefEntries, trailerDict }
const head = Buffer.concat([jpegPart, Buffer.from(afterImage, 'utf8')]);   // see the HTML API below
const headerPos = head.indexOf('%PDF-');                 // inside the COM segment (< 1024)
const pdfStart = head.length;                            // bodyBlock goes right after the HTML layer
const shift = pdfStart - headerPos - split.firstObjOffset;
const entries = await buildPackageEntries(data, originals);   // OriginalFile[] = { kind: 'jpeg'|'png'|'pdf', data }
const zip = prepareZip(entries, { baseOffset: pdfStart + split.bodyBlock.length, date: new Date(data.updatedAt) });
const xrefPos = zip.commentOffset + 1 - headerPos;       // +1: the tail starts with '\n' (see below)
const tail = Buffer.from('\n' + formatPdfTail(split, shift, xrefPos), 'latin1');
const file = Buffer.concat([head, split.bodyBlock, zip.finish(tail)]);
```
- `formatPdfTail` = `xref` table (subsections regrouped, in-use offsets + `shift`) + `trailer\n<<…>>\nstartxref\n<xrefPos>\n%%EOF\n`.
  It must stay ≤ 65535 bytes (ZIP comment limit) — ~20 bytes per object; the sample PDF has ~40 objects, a 300-card document ~400.
- Collision guard (D47/D52): if `bodyBlock` or the zip bytes contain `-->`/`--!>`, retry with `renderPdf(data, { compress: false })`
  and/or `prepareZip(entries, { …, level: n })` / `{ store: true }` (each changes the bytes); error after bounded retries.
- `relocatePdf(split, prefix, gap)` is the tested reference for the offset arithmetic, and the snippet above is tested verbatim
  ("HANDOFF recipe" in `pdf-export.test.ts`: pdf.js + pdf-lib + ZIP reader on the combined bytes).
- Tools to validate the result exist in tests: `readZip` (`server/test/zip-reader.ts`), the Python/.NET/tar/Explorer harness in
  `zip.test.ts`, pdf.js text extraction in `pdf-export.test.ts`.

## Files added/changed in Phase 5
- shared `src/slug.ts` (`slugify`, moved from client; client `lib/files.ts` re-exports it) + `test/slug.test.ts`.
- server `src/exports/html.ts` — `renderStudyHtml`, `renderStudyHtmlParts`, `renderPolyglotHtmlLayer`, `POLYGLOT_HTML_PREFIX`,
  `HTML_ROOT_ID`, `HTML_DATA_ID`, `escapeHtml`, `serializeJsonForHtml`, `cspHash`, `buildCsp`, `documentLang`, `loadTemplateAssets`.
- server `src/exports/html-template/` — `template.html` (head-after-charset … `</body>`, placeholders `{{CSPMETA}} {{SCHEMA}}
  {{TITLE}} {{STYLES}} {{DATA}} {{APP}}`; prettier-ignored), `styles.css`, `app.js` (browser ES2019, ESLint browser globals +
  innerHTML/fetch bans). Loader rejects `</style`, `</script`, `<script`, `<!--`, `-->` in the inline sources.
- server `src/routes/export.ts` (`exportRouter`, `attachmentHeader`), mounted in `src/app.ts`.
- server `scripts/copy-assets.js` (build step: template → dist), `scripts/render-sample.ts` (`npm run sample:html -w server`),
  `scripts/render-fixtures.ts` (e2e fixtures), `scripts/polyglot-sim.ts` (**test-only** polyglot stand-in: `simulatePolyglot`,
  `closesComment`, `cleanRandomBytes`); `package.json` build + `sample:html`.
- server `test/html-export.test.ts` (20 tests).
- client `lib/api.ts` (`exportStudyFile`, `ExportFormat`), `pages/ExportPage.tsx` (HTML export), tests in `ExportPage.test.tsx`, `api.test.ts`.
- e2e `html-export.spec.ts`, `export-html.spec.ts`, `global-setup.ts` (renders fixtures), `paths.ts` (+`HTML_FIXTURES_DIR`,
  `SERVER_DIR`), `smoke.spec.ts` (export assertion); `playwright.config.ts` (`downloadsPath` in OS temp — MAX_PATH).
- `eslint.config.js` (template JS rules; node globals for `server/scripts/**/*.js` and `docs/spikes/**/*.mjs`), `.prettierignore`.
- `docs/samples/biology-notes.{json,html}` (sample input + rendered output).

## API for the Phase 7 polyglot assembler — HTML layer (Phase 5, use exactly this)
```ts
import { renderPolyglotHtmlLayer, POLYGLOT_HTML_PREFIX } from './exports/html.js';
const { comPrefix, afterImage } = renderPolyglotHtmlLayer(data); // data: StudyData (already validated)
// comPrefix === '<!DOCTYPE html><html><head><meta charset="utf-8">'
// afterImage === '-->' + headHtml + bodyHtml + '</html>\n<!--'
const comText = Buffer.from(comPrefix + '<!--\n%PDF-1.7\n%âãÏÓ\n', 'utf8');      // COM payload (≤ 65533 bytes)
// file = FF D8 | FF FE len(comText)+2 | comText | cover JPEG minus SOI/APPn (… EOI)
//      | Buffer.from(afterImage, 'utf8') | PDF objects | ZIP entries + central dir + EOCD(comment = xref/trailer/startxref/%%EOF)
```
Invariants the assembler must check before returning (tests should assert them):
1. JPEG bytes between the COM's `<!--` and `afterImage` contain no `-->` / `--!>` (re-encode cover; D47).
2. **All bytes after `afterImage` (PDF + ZIP + EOCD comment) contain no `-->` / `--!>`** (new requirement, D52): retry with
   a different deflate level / stored entries / a padding object until clean. The app's runtime CSP + scrub is only a backstop.
3. `<meta charset>` within the first 1024 bytes (it is, at ~10 bytes); `%PDF-` within the first 1024 bytes.
4. `afterImage` itself never contains `-->`/`--!>`/`<!--` except its first 3 and last 4 chars (unit-tested here).
Test the result like `e2e/html-export.spec.ts` does with `study-quirks.html` (swap `simulatePolyglot` for the real assembler:
same specs should pass on the real `.jpg` renamed to `.html`). The standalone `.html` for the ZIP's `study-guide.html` is
`renderStudyHtml(data)`.

## Files added/changed in Phase 4
- shared `src/schemas.ts`: schemas built by `buildSchemas('strict'|'draft')`; new `StudyDataDraftSchema`, `parseStudyDataDraft`,
  `countMindMapNodes` (strict exports unchanged). `test/schemas.test.ts` +3 tests.
- client `src/state/studyEdits.ts` — `StudyEdit` union (25 edit types), pure `applyStudyEdit(data, edit, now)`, `REMOVAL_EDITS`,
  `COLLECTION_LIMITS`, `mindMapAbilities(root, id)`, `findNodePath`, `clip`, `isValidId`.
- client `src/state/reducer.ts` — `setTitle` replaced by `editStudy {edit, at}` and `restoreStudyData {data, at}`.
- client `src/state/SessionProvider.tsx` / `context.ts` — API `editStudy(edit)`, `newId(prefix)`, `canUndo`, `undoRemoval()`,
  `dismissUndo()`; debounced draft save (`draftDebounceMs`, default 400) flushed on pagehide/hidden/unmount. `draft.ts` loads
  with `parseStudyDataDraft`.
- client `src/lib/issues.ts` — `ReviewSection`, `fieldId.*` (DOM ids of editor fields), `findIssues(draft)`,
  **`prepareExportData(draft)` → `{ ok: true, data } | { ok: false, issues }` — use this for every export.**
- client `src/components/review/`: `fields.tsx` (`TextField`, `RowActions`, `AddButton`, `TopicSelect`, `EmptyNote`, `ItemNumber`),
  `editorContext.ts` (`useEditor`: edit/newId/announce/focusField/revealIssues), `TopicsEditor`, `DefinitionsEditor`,
  `FlashcardsEditor`, `QuizEditor`, `MindMapEditor`, `PagesEditor`, `UndoToast`; `SectionTabs` (+`flagged` dot).
  `Sections.tsx` (read-only renderers) deleted.
- client pages: `ReviewPage` (editors, Pages tab, warnings dismiss, issue footer + "Show", `?section=&focus=` deep links,
  aria-live announcements, undo notice), `ExportPage` (uses `prepareExportData`; lists empty fields as links; study formats
  say "Fill in the empty fields first" while blocked), `HomePage` ("Untitled notes" fallback).
- client tests: `studyEdits.test.ts` (reducer + property-style random sequences), `ReviewEditors.test.tsx`, rewritten
  `ReviewPage.test.tsx`, `ExportPage.test.tsx` (+2), `lib.test.ts`, `ProcessingFlow.test.tsx` (debounce), `helpers.tsx`
  (`renderApp(path, { draftDebounceMs })`).
- e2e: `e2e/editing.spec.ts` (seeded draft via `page.addInitScript` → edit flashcard + quiz answer → reload → verify; export
  issue links), `smoke.spec.ts` review assertion updated.

## Files added/changed in Phase 3
- server deps: `@google/genai` 3.9, `multer` 2.5 (+`@types/multer`), `sharp` 0.35, `pdf-lib` 1.17, `express-rate-limit` 8.7.
- `server/src/upload/signature.ts` — `detectFileKind(buffer)` (magic bytes).
- `server/src/upload/prepare.ts` — `prepareUpload(files, {maxTotalPages, maxInlineBytes})` → `{ files: PreparedFile[], pages: ExpectedPage[] }`; `displayName`.
- `server/src/middleware/upload.ts` — `createUploadMiddleware(limits)` (multer memory, field `files`), `toUploadHttpError`.
- `server/src/ai/provider.ts` — `AiProvider` interface, `AiProviderError(kind)`.
- `server/src/ai/schema.ts` — `EXTRACTION_RESPONSE_SCHEMA` (Gemini OpenAPI subset, flat mind map).
- `server/src/ai/request.ts` — `SYSTEM_INSTRUCTION` (prompt), `buildGeminiRequest(input, {model})` (pure), `partLabel`.
- `server/src/ai/gemini.ts` — `GeminiProvider` (timeout, abort, error mapping, key redaction), `parseResponse`, `redact`.
- `server/src/ai/normalize.ts` — `normalizeStudyData(raw, {pages, now})`, `buildMindMap`, `clip`, `AiOutputError`.
- `server/src/quota.ts` — `DailyQuota`. `server/src/routes/process.ts` — `processRouter` (rate limit, 503/429 pre-checks, pipeline, error mapping).
- `server/src/app.ts` — `AppDeps.aiProvider` / `AppDeps.now`, `createDefaultProvider(config)`; `config.ts` + `AI_TIMEOUT_MS` (`config.gemini.timeoutMs`).
- `server/scripts/smoke-ai.ts` + script `smoke:ai`; `server/tsconfig.json` includes `scripts`.
- server tests: `fixtures.ts` (real JPEG/PNG/PDF via sharp/pdf-lib, hand-built encrypted PDF, corrupt PDF, spoofed text), `helpers.ts`
  (`FakeProvider`, `aiAnswer(n)`), `prepare`, `normalize`, `gemini`, `quota`, `process-route` tests; `config.test.ts` updated.
- client: `lib/api.ts` shows server message for 413/415/AI_ERROR (D36); `test/api.test.ts` updated.
- e2e: `smoke.spec.ts` now expects "isn’t set up on this server yet" from the real endpoint.
- Docs: README (Gemini key setup, `/api/process`, `AI_TIMEOUT_MS`, `smoke:ai`), `.env.example`, DECISIONS D30–D37, PROGRESS.

## Files added/changed in Phase 2 (Phase 1 file list: see commit 16f6b11)
- shared: `src/constants.ts` (+`ACCEPTED_UPLOAD_TYPES`, `DEFAULT_UPLOAD_LIMITS`), `src/api.ts` (+`ClientConfigSchema`/`ClientConfig`).
- server: `src/routes/config.ts` (`GET /api/config`), mounted in `src/app.ts`; `test/config-route.test.ts`.
- client/src:
  - `lib/api.ts` — `processNotes(files, {signal,onPhase,fetchImpl})`, `ApiError`, `toApiError` (code → friendly message), `fetchClientConfig`.
  - `lib/files.ts` (UploadItem, detectKind, slugify, formatBytes, ids), `lib/validation.ts` (`validateFiles`, `FILE_INPUT_ACCEPT`),
    `lib/pdf.ts` (lazy pdfjs thumbnail + page count), `lib/download.ts` (`downloadBlob`, `originalImageNames`).
  - `state/reducer.ts` (SessionState + reducer), `state/context.ts` (`useSession`), `state/SessionProvider.tsx` (actions, process/cancel,
    /api/config load, draft persistence), `state/draft.ts` (localStorage `notesjpg:draft:v1`).
  - components: `Layout`, `Steps`, `DropZone`, `useFileDrop`, `ErrorList`, `PageTile`, `Thumbnail`, `AddFilesTile`, `ProcessingPanel`,
    `review/SectionTabs`, `review/Sections` (read-only renderers), `ui.ts` (button/link classes). `PlaceholderPage` removed.
  - pages: `HomePage`, `PreviewPage`, `ReviewPage`, `ExportPage`, `NotFoundPage`; `main.tsx` wraps `<SessionProvider>`.
- client/test: `helpers.tsx` (`renderApp(path,{initialState,fetchImpl})`, `makeFile`, `makeItem`, `jsonResponse`), `fixtures/studyData.ts`
  (test-only sample), tests for every screen + api + lib; `setup.ts` stubs object URLs.
- Root: `playwright.config.ts`, `e2e/{global-setup.ts,paths.ts,smoke.spec.ts,tsconfig.json}`; `package.json` (+`test:e2e`, typecheck includes e2e,
  devDep `@playwright/test`); client deps `pdfjs-dist`, devDep `@testing-library/user-event`; `.gitignore` (+`e2e/fixtures/`, `e2e/screenshots/`);
  `eslint.config.js` (e2e/playwright node globals, react-refresh off in tests); README command table.

## Commands
```bash
npm install
npm run dev          # server :3001 (tsx watch) + client :5173 (Vite, proxies /api)
npm run build        # shared → server → client
npm test             # vitest in all workspaces
npm run lint         # eslint, zero warnings
npm run typecheck    # shared, server, client, e2e
npm run test:e2e     # build + Playwright vs the production server (:4319), chromium/firefox/webkit
npm run check:bundle # no API key / server env in client/dist
npm run bench:export -w server # export timings (inline + worker)
npm run format       # prettier --write
npm start -w server  # run built server (after build)
npm run smoke:ai -w server  # one REAL Gemini extraction (needs GEMINI_API_KEY; skips otherwise; uses 1 quota request)
npm run sample:files -w server # re-render docs/samples/biology-notes.{html,pdf,docx,zip} from the .json (alias: sample:html)
```

## Conventions
- Import shared code as `@notes-jpg/shared` (see DECISIONS D13 for how it resolves). Add new exports to `shared/src/index.ts`.
- Server: add routers under `server/src/routes/`, mount in `createApp` on the `/api` router before the 404 handler.
  Throw `HttpError(status, code, message)` for expected errors; codes are in `API_ERROR_CODES` (shared/src/api.ts).
  Pass new dependencies (AI provider, clock, etc.) through `AppDeps` so tests can inject fakes.
- Client: Tailwind tokens `bg-paper`, `text-ink`, `text-ink-muted`, `text-ink-subtle`, `border-line`; font `font-sans` (Inter Variable).
  Icons from `lucide-react` (strokeWidth ~1.75). Server tests use relative imports with `.js` suffix (NodeNext).
- Client state: `useSession()` from `client/src/state/context.ts`. Add new actions to `state/reducer.ts` + a callback in
  `SessionProvider`. Content edits go through `editStudy(edit)` (`state/studyEdits.ts`); new edit types must keep the
  draft `parseStudyDataDraft`-valid (extend the property test's generator). Tests inject state with
  `renderApp(path, { initialState, draftDebounceMs: 0 })` — never ship sample data in the UI.
- Exports: always build from `prepareExportData(state.studyData)` (`lib/issues.ts`); never from the raw draft.
- Export generators live in `server/src/exports/` and are pure; non-TS runtime assets go in a folder listed in
  `server/scripts/copy-assets.js` so `node server/dist` finds them. The HTML template's `app.js`/`styles.css` must never
  contain `</script`, `<script`, `</style`, `<!--` or `-->` (the loader throws) and must keep working in quirks mode.
- Client button styles: `primaryButton`, `secondaryButton`, `iconButton`, `textLink` from `components/ui.ts`. One primary action per screen.

## PLAN REVISION (2026-12-15)
The flagship export is ONE polyglot file `<slug>.jpg` that is a valid JPEG, HTML, PDF and ZIP (rename to switch).
See PROJECT_PLAN.md "FLAGSHIP" and DECISIONS D43–D56; proof in `docs/spikes/polyglot-spike.mjs`.
Phases: 5 HTML study app (done) · 6 content formats · 7 polyglot · 8 import · 9 security · 10 deployment.

## Next tasks — Phase 10 (deployment prep; do not claim a deployment happened)
1. **Production build/start**: one command path documented and tested — `npm ci && npm run build &&
   NODE_ENV=production node server/dist/index.js` (server already serves `client/dist`, D77). Add `npm start` at the
   root (→ `node server/dist/index.js`), a `/api/health`-based health check note, graceful SIGTERM (already closes
   the worker pool). Consider `"engines"`/`.nvmrc` (Node ≥ 20; tested on 24). Decide whether to keep client source
   maps (`client/vite.config.ts` `build.sourcemap`).
2. **Dockerfile** (multi-stage, `node:24-slim` or `-bookworm-slim`, `npm ci --omit=dev` in the runtime stage, non-root
   user, `NODE_ENV=production`, `EXPOSE`/`PORT`), `.dockerignore` (node_modules, test-results, e2e/screenshots,
   .env). **sharp ships a prebuilt linux-x64/arm64 binary** — install on the target platform (never copy a Windows
   `node_modules`); on Alpine use the musl build or avoid Alpine. Build and run the image locally if Docker exists;
   otherwise say it wasn't run.
3. **Host guide** `docs/DEPLOYMENT.md` for one free Node host (Render, Railway or Fly — check their CURRENT free-tier
   terms): ~512 MB RAM → keep `EXPORT_CONCURRENCY=1`, `AI_CONCURRENCY=1–2`, maybe `MAX_UPLOAD_MB=30`; sleep after
   inactivity (first request slow; in-memory quota/rate counters reset on wake/restart — D79); `TRUST_PROXY=1` behind
   the host's proxy (verify the hop count, e.g. with a temporary log of `req.ip`); HTTPS from the host (HSTS then
   applies); single instance only (counters per process); set env vars in the dashboard, never commit `.env`.
4. **Env docs**: README table is current (Phase 9); add a production example block and which values to change on a
   512 MB host.
5. **Gemini API key setup** (README "Gemini API key" section): AI Studio key creation, restricting the key, free-tier
   rate limits (check current numbers), `DAILY_QUOTA`, `smoke:ai` as the first check.
6. **docs/PRIVACY.md**: verify against Google's CURRENT Gemini API terms / "Gemini API Additional Terms of Service"
   (free vs paid tier data use, human review, retention, regions/age limits) — fetch the pages, cite them with the
   date, don't paraphrase from memory. State: notes are sent to Google; no server-side storage; drafts live in the
   browser's localStorage; exported files carry the original photos; opening a notes.jpg sends nothing to AI. Link it
   from the home page notice and README.
7. **User-facing limitations** (README / an "About" note): which apps open which renamed format (PROGRESS matrix:
   Windows verified; macOS/phones unverified), chat apps recompress images, Windows hides extensions, PDF drops
   CJK/emoji (D59), limits (files/MB/pages/day), no accounts/sync, originals kept across reload in IndexedDB (D95; was D23), live
   Gemini unverified until a key is used.
8. Re-run every acceptance command + `npm audit --omit=dev` + `npm run check:bundle`; update PROGRESS/HANDOFF/DECISIONS.

## Issues / notes
- Phase 8: `/api/import` returns originals as base64 in the JSON (≤ 30 MB raw; extra ones counted in `originalsOmitted`).
  A truncated notes.jpg opens from its HTML layer without originals (notice shown). Restored originals, like uploads,
  are now kept across a page reload in IndexedDB (D95; superseded D23).
- "Add pages" processing reuses `state.status`/`ProcessingPanel` ("Your notes couldn't be processed" / "Back to pages"
  copy). Cancelling is possible while uploading. Reprocessing original pages is intentionally not offered in v1.
- Phase 9: opening a file asks first (inline) when a draft exists; a refused file leaves the draft intact (D84).
- Phase 9: rate limits, daily quota and gates are per process (D79). WebKit: Tab skips buttons (macOS default), and
  Playwright's screenshot <style> violates the study guide's CSP — guide pages aren't screenshotted in WebKit.
  Firefox logs "byte stream was erroneous…" for a renamed notes.jpg (binary in comments; filtered by exact text).
- Phase 9: `/api/import` still runs on the main thread (bounded, ~100 ms for 40 MB) — could move into the worker pool.
- Phase 9: the remaining PDF time is fontkit GPOS (`getVariationDelta`); further speed-ups would need a font with
  fewer GPOS lookups or a cross-request layout cache.
- The arrival notice on /review comes from `history.state`, so it reappears if the user reloads /review right after.
- notes.jpg reader coverage: only Windows apps/browsers were verified (see PROGRESS matrix). macOS Preview/Archive Utility, Adobe Reader,
  Firefox and phones are unverified. Chat apps that recompress images destroy the extra layers (tell users to send it as a file).
- `npm run test:polyglot` opens two headed browser windows (Edge, Chrome) for ~5 s each for the PDF-viewer check; `-- --no-headed` skips them.
- Building a max-size notes.jpg takes ~8.5 s (was ~26 s; D78), in a worker thread (D81).
- PDF glyph fallback: CJK/emoji/other scripts become `?`/dropped with a page-1 note (D59). DOCX keeps them.
- `docx-word.test.ts` drives the real Word via COM when installed (~10–20 s per `npm test`); never leaves WINWORD running.
- **Live Gemini unverified.** If the first real run fails schema-wise, check server logs (`[process] invalid AI output`
  lists Zod issues) and adjust `normalize.ts`/the prompt — never relax `StudyDataSchema` for it.
- `npm run test:e2e` forces `GEMINI_API_KEY=''` for its server, so a repo `.env` can't trigger real Gemini calls.
- pdf-lib's `EncryptedPDFError` doesn't pass `instanceof` (ES5 build) — detection also checks the message (D32).
- Server holds uploads in memory, bounded by `MAX_UPLOAD_MB` (50) per request × `AI_CONCURRENCY` (2) (D80).
- npm warns `protobufjs` (dep of `@google/genai`) postinstall isn't in `allowScripts`; not needed at runtime for our use.
- Original files survive a reload in IndexedDB (D95; superseded D23, which kept only StudyData).
- Editing: removing the correct quiz choice makes choice 1 correct (announced + undoable). Key points/choices have no ids,
  so they're keyed by index (an inline error state can shift rows after a removal — cosmetic).
- Undo keeps one snapshot (the last removal) for 8 s; any other edit clears it.
- `field-sizing: content` auto-grows textareas in Chromium; other browsers use the JS fallback (resizes on value change,
  not on window resize).
- pdf.worker.min is a 1.27 MB static asset, only fetched when a PDF thumbnail is rendered.
- `vi.fn` mocks for `fetchImpl` must use the signature `(input: RequestInfo | URL, init?: RequestInit)` or typecheck fails.
- npm 11 warns `esbuild` postinstall isn't in `allowScripts`; everything works (binary comes from the platform optional dep). Run `npm install-scripts approve esbuild` if it ever breaks.
- TypeScript pinned to ~6.0 because typescript-eslint 8 doesn't support TS 7 yet.
- `server/dist` currently imports only types from shared; once runtime shared imports exist, remember `npm run build` builds shared first (already wired in the root script).

## Rules for every phase agent
- Read PROJECT_PLAN.md, DECISIONS.md, PROGRESS.md, HANDOFF.md first; inspect real code before editing.
- Run `npm run build`, `npm test`, `npm run lint` (and relevant browser tests) before reporting.
- At the end: update PROGRESS.md, HANDOFF.md (files changed, commands, next tasks), DECISIONS.md if new decisions.
- Commit with a message `phase N: ...`.
- Never fabricate test results. Never put secrets in client code.

## Note (orchestrator, after Phase 6)
- The Microsoft Word COM test is now opt-in: `WORD_COM_TEST=1 npx vitest run test/docx-word.test.ts` in `server/`. It launches Word and force-closes Word processes it started, so it must not run on every `npm test`.
