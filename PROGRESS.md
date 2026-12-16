# Progress

**Current phase:** 10 complete (live AI verified, deployment prep). Phases 1–10 complete. **Plan revised 2026-12-15:** flagship is a single polyglot `.jpg` (JPEG+HTML+PDF+ZIP) — see PROJECT_PLAN.md.

| Phase | Status | Tests |
|---|---|---|
| 1 Foundation | ✅ done (2026-12-15) | 35 passing (shared 16, server 14, client 5) |
| 2 Minimal UI | ✅ done (2026-12-15) | 85 unit/integration (shared 16, server 16, client 53) + 8 Playwright (4 specs × desktop/mobile) |
| 3 Upload & AI | ✅ done (2026-12-15) — live Gemini call **not verified** (no key in env) | 139 unit/integration (shared 16, server 66, client 57) + 8 Playwright |
| 4 Content editing | ✅ done (2026-12-15) | 204 unit/integration (shared 19, server 66, client 119) + 12 Playwright (6 specs × desktop/mobile) |
| 5 HTML study app | ✅ done (2026-12-15) — standalone .html + polyglot HTML layer (quirks-mode safe) | 233 unit/integration (shared 22, server 86, client 125) + 30 Playwright (15 tests × desktop/mobile) |
| 6 Content formats (PDF, DOCX, CSV, JSON, ZIP contents) | ✅ done (2026-12-16) — PDF (classic xref, Inter), DOCX, CSV, JSON, ZIP writer + package, 3 new routes, export UI | 281 unit/integration (shared 22, server 129, client 130) + 34 Playwright (17 tests × desktop/mobile) |
| 7 notes.jpg polyglot (flagship) | ✅ done (2026-12-16) — cover, assembler + verifier, `/api/export/jpg`, export UI, real-reader matrix | 304 unit/integration (shared 22, server 150 + 1 opt-in Word, client 132) + 40 Playwright (20 × desktop/mobile) + `test:polyglot` 23 pass / 1 skip |
| 8 Import & extension | ✅ done (2026-12-16) — `/api/import` (notes.jpg under any name, .html, .zip, .json; no AI/quota), safe ZIP reader, `mergeStudyData`, Open / Add pages UI, `-vN` export names | 341 unit/integration (shared 31, server 165 + 1 opt-in Word, client 145) + 44 Playwright (22 × desktop/mobile) + `test:polyglot --no-headed` 20 pass / 4 skip |
| 9 Security, testing, optimization | ✅ done (2026-12-16) — rate limits/quota/gates/timeouts, worker-thread builds, notes.jpg 24.7 s → 8.5 s, helmet + strict CSP, server serves client/dist, threat model, Firefox + WebKit | 379 unit/integration (shared 31, server 191 + 1 opt-in Word, client 157) + 109 Playwright on the production build (Chromium 1280/375, Firefox, WebKit; 3 skipped by design) + `test:polyglot --no-headed` 20 pass / 4 skip |
| 10 Live AI + free deployment prep | ✅ done (2026-12-16) — real Gemini verified, retry/busy, env files, Dockerfile (built+run), prepare-space, privacy/limits/deploy docs; **hosting caveat: HF Docker Spaces need a paid plan** | see Phase 10 section |

## Phase 10 verification (live AI + free deployment prep, 2026-12-16)
- **Live Gemini (real key from `server/.env.local`, model `gemini-3.5-flash-lite`)**: handwriting photo (27 lines) 200 in 15.2 s, all lines faithful;
  generated Taglish image 200 in 8.3 s, exact; generated 2-page PDF 200 in 6.2 s, exact. A real 503 "high demand" burst was hit once
  (3 attempts, ~14 s, friendly 502) and the next request succeeded. Export notes.jpg 0.3-1.3 s, `verify:jpg` ok, `/api/import` identical data, zero AI.
  Details: `docs/LIVE-AI-RESULTS.md`. Quality caveat: cut-off numbering on the real photo was renumbered "1)". Only 3 live requests were made.
- Retry/busy path: unit-tested with the fake SDK (503 x3 -> busy, 503 then ok, ECONNRESET retry, no retry for 429/400/500/safety, budget and abort honoured).
- Env files: `server/src/env.ts` + `test/env.test.ts`; e2e config forces `GEMINI_API_KEY=''` and `NOTES_JPG_SKIP_ENV_FILES=1`; the whole suite was run with the real `.env.local` present.
- Docker: **built and run** locally (Docker Desktop 29.9): image 148 MB, uid 1000, port 7860, `/api/health`, SPA `/about`, jpg + pdf export, fonts + html-template
  present, HEALTHCHECK healthy; also built/run from the folder produced by `scripts/prepare-space.mjs` (no `.env*` inside). Not run on any host.
- Cloudflare: `wrangler pages dev` ran locally against the production server (health, jpg export byte-identical with Content-Disposition, 404, SPA). Not deployed.
- **Finding:** HF docs say Docker Spaces need a paid plan; see D89 and `docs/DEPLOY-RENDER.md`.
- Gates: typecheck, lint, build, check:bundle ok; unit tests shared 31, server 206 (+1 skipped), client 159; e2e and polyglot: see the final numbers in HANDOFF.

## Phase 9 verification (actual output, 2026-12-16)
- `npm run typecheck` — exit 0. `npm run lint` — 0 problems. `npx prettier --check .` — clean.
- `npm test`: shared `31 passed`; server `Test Files 17 passed | 1 skipped · Tests 191 passed | 1 skipped` (skip =
  opt-in Word COM); client `Test Files 11 passed · Tests 157 passed`.
  - new `server/test/limits.test.ts` (23): separate budgets html/pdf/docx vs zip/jpg; import vs process; every 429 =
    `{error:{code:'RATE_LIMITED',message}}` + `Retry-After` + `RateLimit-Policy`; per-IP daily cap counts only
    successful reads (a 415 doesn't); `QUOTA_EXCEEDED` → `Retry-After` 7200 at 22:00 UTC; `TRUST_PROXY=1` separates
    `X-Forwarded-For` clients, `false` ignores the header; store factory called for all 5 policies; 413 before
    reading for process (`MAX_UPLOAD_MB`), import, export originals, 5.5 MB JSON; `ConcurrencyGate` (max/queue/503
    `SERVER_BUSY` + `Retry-After`, double release, waiting client leaves, middleware); export overflow → 503; security
    headers; static client (immutable assets, `no-cache` index, SPA fallback for /review /export /add-pages, 404 for
    missing assets/APIs/traversal; no build → no static); 404 and file names never echo markup; **no temp files**
    (TMP/TEMP/TMPDIR → empty dir, process + 5 exports + import, dir still empty); server timeouts; **worker pool:
    `/api/health` answered every ~100 ms during a max-size notes.jpg build, max latency < 1 s**; timeout → 503
    `EXPORT_TIMEOUT` and the pool recovers; abort terminates the worker; `getAppResources(app).close()`.
  - `config.test.ts` (+2: defaults, `TRUST_PROXY` parsing), `pdf-export.test.ts` (+1: fast layout patches 3 faces,
    "->" stays 2 glyphs), `polyglot.test.ts` (package's reviewer.pdf = the PDF layer's render), client `api.test.ts`
    (+offline copy, SERVER_BUSY / 502 / 503 / 500, EXPORT_TIMEOUT, import error states), `ImportFlow.test.tsx`
    (+inline replace confirm: Keep editing sends nothing; Replace and open → /api/import → restored).
- `npm run build` — OK. `npm run check:bundle` — `17 files in client/dist, no API key, no GEMINI_API_KEY, no server
  env` (sourcemaps checked for key values only; they contain React's `process.env.NODE_ENV`). `npm audit --omit=dev`
  — **found 0 vulnerabilities**.
- `npm run test:e2e` (build + production server `node server/dist/index.js` on :4319) — **`109 passed, 3 skipped
  (6.0m)`** (skips = the responsive screenshot test runs only in the Chromium desktop project). New
  `e2e/production.spec.ts`: headers on `/` (CSP without unsafe-*, frame-ancestors none, XFO DENY, nosniff,
  no-referrer, Permissions-Policy, `no-cache`), immutable hashed asset, SPA fallback/404s, PNG + PDF thumbnails
  (pdf.js worker), bundled Inter loaded, **zero CSP violations** (DOM `securitypolicyviolation` + console) — in
  Chromium, Firefox and WebKit; **core workflow**: upload PNG + 2-page PDF → Process (only `/api/process` mocked via
  `page.route`, multipart carried both files) → edit title + flashcard → `biology-notes.jpg` → verifier OK (JPEG
  1200×1500, HTML title, PDF objects, ZIP with `originals/page-1.png` byte-equal + `page-2.pdf`, edited card in
  study-data.json) → same file renamed .html opened offline in the SAME browser (BackCompat, runtime CSP meta
  `default-src 'none'` installed, no `%PDF` text, no page errors) → reopened from home (inline confirm) → "2 original
  pages were restored", no AI call → Add pages (only the new file sent) → `biology-notes-v2.jpg` verified, 3 cards,
  4 pages; **error states** (process 413/415/429/503 busy/500/offline, export 413/429/503 timeout/500/offline, import
  413/429/503/offline) each show their message.
- `npm run test:polyglot -- --no-headed` — `20 passed, 0 failed, 4 skipped`.
- Ports 4319/3001/5173 free afterwards; no browser processes left.

### Performance (max-size document: 50 pages × 20 000 chars, 300 cards, 200 questions, 300 mind-map nodes)
| Step | Before | After |
|---|---|---|
| PDF render (pdfkit + fontkit shaping) | 12 032 ms (×2 per notes.jpg) | 7 563 ms (×1) |
| DOCX | 536 ms | 549 ms |
| cover JPEG | 192 ms | 188 ms |
| verify | 109 ms | 92 ms |
| **notes.jpg total (inline)** | **24 656 ms** | **8 430 ms** (2.9× faster) |
| notes.jpg in a warm worker thread (production path) | — | 9 149 ms (main thread free) |
| normal sample notes.jpg | 639 ms | 276 ms |
Profile (`node --cpu-prof`): fontkit `applyChainingContext` (Inter's `calt`) was the top self-time; disabling
`calt`/`rclt` while keeping pdfkit's word cache + rendering the PDF once gave the gain (D78). Remaining top cost:
fontkit GPOS `getVariationDelta`. Measured with `npm run bench:export -w server`.

### Browser matrix (Playwright, production build, Windows 10)
| Flow | Chromium desktop 1280 | Chromium mobile 375 | Firefox | WebKit |
|---|---|---|---|---|
| App: upload, thumbnails, review/edit, export all formats, import, add pages, error states | ✅ | ✅ | ✅ | ✅ |
| Strict CSP, zero violations | ✅ | ✅ | ✅ (after Zod jitless) | ✅ |
| Standalone study guide via file:// (offline) | ✅ | ✅ | ✅ | ✅ |
| notes.jpg renamed .html via file:// (quirks + runtime CSP; stray markup blocked) | ✅ | ✅ | ✅ (console notice "byte stream was erroneous…" — cosmetic) | ✅ (onload= blocked, no violation event fired) |
| Pixel-identical standalone vs quirks vs real notes.jpg | ✅ | ✅ | ✅ | ✅ |
Notes: WebKit here is Playwright's Windows WebKit build, not Safari on macOS/iOS. WebKit's Tab key skips buttons
(macOS default) so the keyboard-focus check is skipped there. Guide pages aren't screenshotted in WebKit (Playwright's
screenshot `<style>` would itself violate the guide's CSP).

### Responsive review
`e2e/screenshots/responsive-{375,768,1280}-{home,preview,process-error,review-summary,review-flashcards,review-quiz,
review-mindmap,review-pages,add-pages,export,export-done,home-replace-confirm,not-found}.png` (39) — no horizontal
overflow asserted on each; reviewed by eye. Fix made: the inline replace confirm first used a second black primary
button next to "Choose files" — now a secondary button + text link (one primary per screen). The review tab strip
scrolls horizontally at 375 px by design.

### Not verified
Live Gemini (no key; `/api/process` mocked in the browser tests only). macOS Safari / iOS / Android browsers.
Multi-instance deployments (counters per process, D79).

## Phase 8 verification (actual output, 2026-12-16)
- `npm run typecheck` — exit 0 (shared, server, interop, client, e2e).
- `npm test`: shared `Test Files 3 passed · Tests 31 passed`; server `Test Files 16 passed | 1 skipped · Tests 165 passed | 1 skipped` (skip = opt-in Word COM); client `Test Files 11 passed · Tests 145 passed`.
  - `shared/test/merge.test.ts` (9): fresh ids for colliding p1/t1/d1/f1/q1 + remapped `topicId`/`warning.pageId`, strict-valid result; title/subject/createdAt kept, languages united, updatedAt; **old part deep-equal + inputs not mutated (deep-frozen)**; same-title topic only gains missing key points; identical copy adds only pages; limits (299 + 5 cards → 300, 4 trimmed; 49 + 3 pages → 50, 2 trimmed); mind map 20-children / 300-node caps; `freshId` edge cases incl. 64-char ids; NFKC compare; property test 60 random pairs (valid, old part intact, refs valid, unique mind-map ids, no duplicate fronts).
  - `server/test/import.test.ts` (15): a **real polyglot from `buildNotesJpg`** (hostile title/front `</script><script>…`, `<!--`, `-->`, `--!>`, `<img onerror>`; JPEG + PNG originals) imports with identical data and byte-equal originals; posted as `.jpg/.html/.pdf/.zip/no extension` → same result; package `.zip` (also re-zipped inside a folder), standalone `.html`, `study-data.json` (BOM + whitespace); truncated notes.jpg (ZIP part cut) still opens with a notice; **fake provider calls = 0 and injected quota unchanged** across all imports; normal photo / PNG / PDF / reviewer.pdf / text / plain HTML / foreign ZIP → 415 `NOT_AN_EXPORT`; newer version via JSON, HTML meta and a patched notes.jpg → 422 `UNSUPPORTED_EXPORT_VERSION` ("format N"), version 0 → `INVALID_EXPORT`; schema-invalid data (details), broken JSON, invalid UTF-8, unescaped `</script>` in a hand-made data block, cut-off data block → 422; `__proto__`/`constructor` keys don't pollute and are dropped; 9 MB JSON → 413, file over `MAX_IMPORT_MB` → 413, JSON cap in a notes.jpg; ZIP names `../evil.txt`, `/abs`, `C:/`, `a\..\b` → 422 unsafe name; traversal name inside a notes.jpg's ZIP layer → data opens, no originals; 40 MB zero bomb → ratio refusal; lying uncompressed size → refused by `maxOutputLength`; 301 entries → too many; truncated ZIP; CRC mismatch; request errors (no file, JSON body, 2 files, wrong field → 400; rate limit → 429); `/api/process` with a notes.jpg (any name, or mixed with a photo) → 415 `IS_EXPORT`, provider never called, quota unchanged, while a normal photo still costs exactly 1 call/1 quota.
  - client `ImportFlow.test.tsx` (13): notes.jpg sniffed by bytes (renamed `.pdf` too), `splitExports`; `exportBaseName` (`-v2`, `-v3`, `v9 → v10`, renamed file, retitled); `describeMerge`; `importStudyFile` posts one file, restores originals as byte-equal Files, server messages for 415/422, invalid response rejected; Home "Open a notes.jpg file" → only `/api/import` → /review restored (draft deep-equals the data, origin persisted, "opened from …", notice) → /export filename `…-v2.jpg`, no "photos not kept" note; notes.jpg dropped on the upload area is opened (no `/api/process`); notes.jpg among photos refused, photos kept; honest 415 message; Add pages: only the new file in the `/api/process` form, merged report, old items deep-equal in the saved draft, ids p1–p3, export `-v2`; notes.jpg refused as a page; 50-page block; failed processing keeps data. `HomePage.test.tsx` updated for the async drop handling and the second (quiet) button.
- `npm run lint` — 0 problems. `npx prettier --check .` — clean.
- `npm run build` — OK. Built server (`NODE_ENV=production PORT=3099 node server/dist/index.js`, stopped by PID, port free after): `POST /api/import` with `docs/samples/biology-notes.jpg` → 200, `source notes-jpg`, title "Biology Notes — The Cell"; with `e2e/fixtures/notes-page.png` → 415 `NOT_AN_EXPORT`.
- `npm run test:e2e` — `44 passed (1.9m)`. New `e2e/import.spec.ts` (desktop + mobile): seeded draft → /export → `biology-notes.jpg` (verified) → localStorage cleared → home "Open a notes.jpg file" → /review, notice "Nothing was sent to the AI", draft **deep-equals the seeded data**, exactly 1 `/api/import` and **0 `/api/process` requests** → Add pages with the PNG fixture, `/api/process` mocked with `page.route` (no key here; test only) and called **once with only `notes-page.png`** → notice "Added 1 page, 1 topic, 1 definition, 1 flashcard, 1 quiz question and 1 mind map item. Skipped 1 flashcard you already had." → old part deep-equal, ids p1/p2, createdAt kept → /export shows `biology-notes-v2.jpg` → downloaded, `verify-notes-jpg` OK, its `study-data.json` has both topics, all 3 cards, 2 questions, both pages, `originals/page-1.png` byte-equal to the upload, guide contains old + new text → the v2 file renamed `.zip` dropped on the normal upload area is opened (0 process calls), "1 original page was restored", next name `biology-notes-v3.jpg`. Second test: standalone `study.html` and the real notes.jpg renamed `study-jpg.html` open; the PNG photo is refused with "This file isn’t a notes.jpg export."; 0 `/api/process`. Ports 3001/5173 free afterwards.
- `npm run test:polyglot -- --no-headed` — `20 passed, 0 failed, 4 skipped` (3 headed PDF-viewer checks skipped by the flag, 7-Zip not installed); no msedge/chrome processes left.
- Screenshots reviewed: `e2e/screenshots/{desktop,mobile}-import-{home,opened,add-pages,merged,export-v2}.png` (quiet "Open a notes.jpg file" link under the drop zone; "+ Add pages" text link in the review meta row; notice with a left hairline; one primary button per screen).
- **Not verified:** a live Gemini call for "Add pages" (no key; the merge is tested with mocked `/api/process` responses).

## Phase 7 verification (actual output, 2026-12-16)
- `npm run typecheck` — exit 0 (shared, server, server `tsconfig.interop.json` (DOM lib for the interop script), client, e2e).
- `npm test`: shared `22 passed`; server `Test Files 15 passed | 1 skipped · Tests 150 passed | 1 skipped` (skipped = opt-in Word COM test); client `132 passed`.
  - new `server/test/polyglot.test.ts` (20): cover (glyph outlines only, 1200×1500, deterministic; wrap/ellipsis/9 topics → 6 + "3 more"; Filipino kept, CJK → "?", emoji dropped, "Study notes" fallback, unbreakable word); comment-safe (finder; adversarial fixed-Huffman input built from literals that encode to `-`/`>` → shifts happened, output clean, inflates back; ZIP body fallbacks; zlib streams); sample notes.jpg (byte layout, sharp decode of the whole file, exact HTML layer, embedded data, pdf.js text + Title, pdf-lib from header, ZIP entries byte-equal to `buildPackageEntries`, nested reviewer.pdf + study-guide.html valid); determinism; Filipino + hostile `-->`/`--!>`/`<!--` in title/subject/topics/cards (no terminator after the HTML; PDF Title read back via hex); originals PNG/JPEG/PDF byte-equal; 3 × 1.5 MB incompressible originals containing `-->` → 3 fixed-Huffman fallbacks, byte-equal; **forced collisions**: poisoned cover ×2 → quality 87 on attempt 3; always-poisoned cover → error after 4; poisoned FlateDecode stream → re-encoded (`rewrittenPdfStreams 1`), still inflates to the same bytes, pdf.js OK; terminator in a dict → uncompressed PDF retry, error if persistent; ZIP name `extra--` + data `>` → layout retry 2 succeeds; name `bad-->.txt` → error; `pdfXref: 'before-zip'` (pdf.js + pdf-lib); **max-limits data** (50 pages × 20 000 chars, 50 topics × 20 points, 200 definitions, 300 cards, 200 questions × 6 choices, 300 mind-map nodes) → 4.6 MB (< 8 MB budget), 2419 PDF objects, xref still in the comment (48.5 KB), ~26 s; `verifyNotesJpg` rejects `-->` in JPEG/PDF/ZIP regions, truncation, wrong startxref, a plain JPEG.
  - `export-routes.test.ts` +2: `/api/export/jpg` JSON → 200 `image/jpeg`, RFC 5987 `<slug>.jpg`, no-store, nosniff, verified; multipart originals inside the ZIP layer; 415/400 errors.
  - client +2 net: notes.jpg first/default/Recommended, "Or download one format", one button; generate jpg → `/api/export/jpg`, rename help (html/pdf/zip names + File name extensions tip); multipart originals for jpg; `exportStudyFile('jpg')` multipart.
  - `WORD_COM_TEST=1 vitest run test/docx-word.test.ts` → 1 passed (Word 16 opens the re-packed DOCX); no WINWORD left.
- `npm run lint` — 0 problems. `npx prettier --check .` — clean.
- `npm run build` — OK. Built server (`NODE_ENV=production PORT=3099 node server/dist/index.js`, stopped by PID): `POST /api/export/jpg` with `docs/samples/biology-notes.json` → 200 `image/jpeg`, `filename="biology-notes-the-cell.jpg"`, body **byte-identical** to `docs/samples/biology-notes.jpg`; `{}` → 400.
- `npm run test:e2e` — `40 passed (1.6m)`. New `e2e/export-jpg.spec.ts` (desktop + mobile): seeded draft (a topic titled `Energy --> ATP`) → /export → notes.jpg is the first, checked radio → Generate → `biology-notes.jpg` downloaded → `scripts/verify-notes-jpg.ts` OK → opened as .jpg in Chromium (naturalWidth 1200) → copied to .html, offline: BackCompat, title, `Energy --> ATP` visible, no `%PDF`/U+FFFD, flashcard flip, quiz correct, mind map, reload restores tab, only the file requested, no console errors; no horizontal overflow at 375 px. `html-export.spec.ts` now also runs every offline test (tabs, persistence, hostile data, no CSP violations) against the **real** notes.jpg renamed .html (mode `jpg`), and the pixel-identical comparison includes it (all 4 tabs, 1280 and 375 px). Ports 3001/5173 free afterwards.
- `npm run test:polyglot` — `23 passed, 0 failed, 1 skipped` (file: sample + a Filipino definition + a JPEG and a PNG original, 341 KB). **Reader compatibility matrix (this machine, Windows 10):**

  | Layer | Reader | Result |
  |---|---|---|
  | JPEG | sharp 0.35 (libvips/libjpeg-turbo), full decode | ✅ 1200×1500 |
  | JPEG | Windows GDI+ `System.Drawing.Image.FromFile` | ✅ ImageFormat.Jpeg, pixel read |
  | JPEG | Chromium (Playwright), Edge 159, Chrome 158 — file opened as .jpg | ✅ naturalWidth 1200 |
  | HTML | Chromium file://, offline, 1280 px and 375 px | ✅ 4 tabs, reload persistence, 0 requests besides the file, 0 console errors, 0 CSP violations, no stray content |
  | HTML | Microsoft Edge 159.0.4402.55 (`channel: msedge`) | ✅ same checks |
  | HTML | Google Chrome 158.0.8127.108 (`channel: chrome`) | ✅ same checks |
  | PDF | pdf.js (legacy) | ✅ 7 pages, title + "Ang Niño ay nasa Parañaque" |
  | PDF | pdf-lib (from the `%PDF-` offset) | ✅ 7 pages, Title |
  | PDF | **Edge built-in PDF viewer (headed)** | ✅ page 1 rendered (screenshot reviewed), "1 of 7" |
  | PDF | **Chrome built-in PDF viewer (headed)** | ✅ page 1 rendered, title shown from document info |
  | PDF | xref-before-ZIP variant (D67): pdf.js, Edge viewer | ✅ |
  | ZIP | own strict reader (CRC) | ✅ 9 entries |
  | ZIP | Python 3.14.4 `zipfile` (`-I`), `testzip()` + extract | ✅ byte-equal |
  | ZIP | .NET `ZipFile.ExtractToDirectory` | ✅ byte-equal |
  | ZIP | `C:\Windows\System32\tar.exe` (libarchive) | ✅ byte-equal |
  | ZIP | Explorer `Shell.Application` (zipfldr): NameSpace listing **and** `CopyHere` extraction | ✅ 9 listed, byte-equal |
  | ZIP | extracted `study-guide.html` (standards mode, no errors) and `reviewer.pdf` (pdf.js) | ✅ |
  | ZIP | 7-Zip | ⏭ not installed |
  | PDF | Adobe Acrobat/Reader, SumatraPDF | ⏭ not installed (not verified) |
  | — | macOS (Preview, Archive Utility, Safari), Linux viewers, Firefox, iOS/Android | ❌ not verified (no such environment here) |

  No msedge/chrome processes remained after the run (`tasklist` count 0 before and after).
- Screenshots reviewed: `e2e/screenshots/polyglot-cover.png` (cover: warm off-white, Inter, hairlines, numbered topics, counts, footer), `polyglot-jpg-msedge.png`, `polyglot-html-{chromium,msedge,chrome,mobile}-{summary,quiz,mindmap}.png`, `polyglot-pdf-msedge.png`, `polyglot-pdf-chrome.png`, `polyglot-pdf-msedge-alt-xref.png`, `{desktop,mobile}-export-jpg{,-done,-as-html}.png`, `*-html-jpg-*.png`.
- Sample: `docs/samples/biology-notes.jpg` (274 252 bytes; `npm run sample:files -w server`); `biology-notes.docx`/`.zip` re-rendered (deterministic DOCX now).

## Phase 6 verification (actual output, 2026-12-16)
- `npm run typecheck` — shared, server (incl. scripts + tests), client, e2e: exit 0.
- `npm test`:
  - shared: `Test Files 2 passed (2) · Tests 22 passed (22)` (unchanged).
  - server: `Test Files 15 passed (15) · Tests 129 passed (129)` (was 86). New:
    - `pdf-export.test.ts` (16): sample PDF → classic xref (`\nxref\n0 N`, free entry 0, `trailer`/`startxref`/`%%EOF`, startxref points at `xref`), no `/ObjStm`, no `/Type /XRef`; **pdf-lib** load (A4, page count, Title, Creator) and **pdf.js legacy build** text extraction (title, definition term + text, every section heading, `1 / N` … `N / N` footers, warnings block, answer key after the last question with `1. B — Mitochondrion`); Filipino/emoji/CJK document: subset `+Inter` font, `Kasaysayan ng Pilipinas — Señora Ñ`, `Ang Niño ay nasa Parañaque; Ñ, á é í ó ú — “siya’y” …` extracted verbatim, CJK → `??`, no emoji left, lost-characters note shown, 402-char unbroken word wrapped and complete; 300 cards + 200 questions → 88 pages in ~1 s; byte-identical output for the same data; `compress:false` variant; `pdfSafeText` unit cases; `splitPdf` on the reviewer (re-emitted table identical), `relocatePdf` with a JPEG-like prefix + 14 KB gap opens in pdf.js and pdf-lib and re-splits to the same body; the exact HANDOFF recipe (PDF body + package ZIP whose EOCD comment is the PDF tail) opens in pdf.js, pdf-lib and the ZIP reader; hand-written PDF with **two xref subsections** (`0 4` + `5 1`) split/relocated/opened; pdf-lib output accepted; object-stream PDF, incremental update (`/Prev`), non-PDF, missing `%%EOF`, bad startxref rejected.
    - `formats.test.ts` (12): CSV guard/quoting, flashcards.csv round-trip (BOM bytes EF BB BF, commas/quotes/CRLF inside quotes, Filipino, flag emoji, `'@SUM(1,2)`, `'-2+3`, `'\tTabbed`), quiz.csv 10 fixed columns/answer letters/empty unused choices; JSON pretty-print + strict round-trip, invalid refused; DOCX: unzipped with an independent reader (CRC-checked), `[Content_Types].xml`, `_rels/.rels`, `word/document.xml`, `docProps/core.xml` present, **every XML part well-formed (saxes)**, expected text incl. tables; Filipino/emoji kept, control chars stripped; `buildPackageEntries` order/contents/originals/README.
    - `zip.test.ts` (8): strict reader round-trip (deflate/stored, UTF-8 flag), `baseOffset` + comment layout, name/limit validation, DOS time; **real tools on this machine**: Python `zipfile` (`python -I`, `testzip()` clean), .NET `ZipFile.ExtractToDirectory` (PowerShell), `C:\Windows\System32\tar.exe`, Explorer `Shell.Application` NameSpace listing (recursive) — each for the plain package and for the same archive behind a 4 KB prefix with an xref-like EOCD comment; extracted bytes equal to the entries.
    - `docx-word.test.ts` (1): **Microsoft Word 16.0.20326 (installed here) opens both DOCX files via COM** (hidden, read-only), page count > 0, text contains term/“Answer key”/title/`Ang Niño ay nasa Parañaque`; script `test/word-open.ps1` closes, quits and kills any WINWORD it started — `tasklist` shows no WINWORD afterwards.
    - `export-routes.test.ts` (8): supertest for pdf/docx/zip — status, Content-Type, RFC 5987 Content-Disposition, no-store, nosniff, parsed bodies; 400 invalid/no body/malformed JSON; zip JSON vs multipart (originals byte-equal, in order), multipart errors (missing data, bad JSON, invalid StudyData, non-image 415, too many 400, too large 413, wrong field 400), non-ASCII title.
  - client: `Test Files 10 passed (10) · Tests 130 passed (130)` (+5: all four formats enabled with filename previews; pdf/docx/zip generate flow with busy + success copy and the right endpoint; zip sends multipart with the in-memory files; originals still downloadable; `exportStudyFile` multipart vs JSON + 415 message).
- `npm run lint` — 0 problems. `npx prettier --check .` — clean.
- `npm run build` — OK. Built server (`NODE_ENV=production PORT=3099 node server/dist/index.js`, stopped by PID afterwards): `POST /api/export/{html,pdf,docx,zip}` with `docs/samples/biology-notes.json` → 200 with the right Content-Type/Disposition (`biology-notes-the-cell.<ext>`); the served PDF is **byte-identical** to `docs/samples/biology-notes.pdf`; multipart zip with one JPEG original → 200, Python lists 8 entries incl. `originals/page-1.jpg`, `testzip()` None; `{}` → 400.
- `npm run test:e2e` — `34 passed (1.1m)`. New `e2e/export-formats.spec.ts` (desktop + mobile): seeded draft → /export → downloads `biology-notes.pdf` (magic, no `/ObjStm`, pdf-lib + pdf.js text incl. `Ang Niño ay nasa Parañaque`), `biology-notes.docx` (PK, content types, Filipino text in document.xml), `biology-notes.zip` (7 entries in order, JSON title, CSV BOM + quoting + formula guard, html data block, nested PDF loads); second test uploads the PNG fixture, navigates client-side to /export and checks `originals/page-1.png` is byte-equal to the upload. `smoke.spec.ts` now expects the PDF option enabled. Ports 3001/5173 free afterwards.
- Visual check: sample PDF pages rendered with pdf.js in Chromium and reviewed (header, warnings, topics, definitions, two-column flashcards, quiz, answer key, original text, footers; international PDF with the lost-characters note and wrapped long word); mobile/desktop export screenshots (`e2e/screenshots/*-export-formats-done.png`).
- Samples: `docs/samples/biology-notes.{pdf,docx,zip}` (`npm run sample:files -w server`; `.html` unchanged).
- **Not verified:** PDF in Adobe Acrobat / Edge's viewer / macOS Preview (only pdf.js + pdf-lib); DOCX in Google Docs, Pages or LibreOffice (only Word 16 + XML checks); CSV import into Excel/Anki by hand.

## Phase 5 verification (actual output, 2026-12-15)
- `npm run typecheck` — shared, server (incl. scripts), client, e2e: exit 0.
- `npm test`:
  - shared: `Test Files 2 passed (2) · Tests 22 passed (22)` (+3 `slugify`).
  - server: `Test Files 10 passed (10) · Tests 86 passed (86)` — new `html-export.test.ts` (20): markers/doctype/lang/CSP without unsafe-inline; JSON round-trip deep-equals input; hostile payloads (`</script><script>window.__pwned=1</script>`, `<!--`, `-->`, `--!>`, U+2028/2029, Filipino/漢字/emoji, `{{APP}}`) stay inside the data block and round-trip; CSP hashes equal sha256 of the exact inline script and style; no `http(s)://`, `src=`/`href=`, `url(`, fetch/XHR anywhere; no innerHTML/outerHTML/insertAdjacentHTML/eval/new Function in app.js; 300 cards + 200 questions < 1 MB and < 500 ms; polyglot layer contract (fixed COM prefix, `-->`…`</html>\n<!--`, no other comment open/close even with hostile data, same CSP carried as `notesjpg-csp`, identical body); simulator output is a real JPEG (sharp metadata); helpers; supertest `POST /api/export/html` 200 + headers (RFC 5987), non-ASCII title → `notes.html`, 400 invalid/draft-like/no body, 400 malformed JSON, 413 > 5 MB.
  - client: `Test Files 10 passed (10) · Tests 125 passed (125)` (+6: ExportPage HTML enabled/default, posts trimmed validated draft and downloads `<slug>.html` with busy state, 400 → friendly alert, network error, blocked while fields empty; `exportStudyFile` request + error mapping).
- `npm run lint` — 0 problems (also fixed: `docs/spikes/*.mjs` now linted with Node globals). `npx prettier --check .` — clean.
- `npm run build` — OK; `copied exports/html-template → dist/exports/html-template`. Built server (`NODE_ENV=production PORT=3099 node server/dist/index.js`, stopped by PID afterwards): `POST /api/export/html` with docs/samples/biology-notes.json → 200, `Content-Disposition: attachment; filename="biology-notes-the-cell.html"; filename*=UTF-8''biology-notes-the-cell.html`; body **byte-identical** to `docs/samples/biology-notes.html` rendered from source; invalid body → 400.
- `npm run test:e2e` — `30 passed (58.9s)`. New `e2e/html-export.spec.ts` (files opened via file:// with `setOffline(true)` + route abort; asserts every request is the file itself, zero console errors, zero CSP violations): for BOTH the standalone file (CSS1Compat) and the simulated polyglot (BackCompat): no stray nodes/text outside the root, summary (topics, glossary, collapsible page text), ARIA tab keyboard (←/→/Home/End), flashcards (click/Space/Enter flip, ←/→ and buttons, "n / 10", Needs review/Known with counts, Review only, Shuffle/In order), quiz (wrong answer reveals correct + explanation, focus to Next, A–F keys, result 5/6, retry missed, retry all), mind map (SVG node count, fits viewport, outline toggle, zoom), reload restores tab/marks/quiz, Reset progress; hostile file: payloads shown as text, `window.__pwned` undefined, no injected elements, exactly 2 scripts/1 style. Plus: quirks vs standalone screenshots **pixel-identical** on all 4 tabs (1280 and 375 px); stray `-->`+script/handler/style after `</html>` blocked by the app-installed CSP and removed; works with localStorage throwing; reduced motion swaps faces without 3D. New `e2e/export-html.spec.ts`: seeded draft → edit title → /export → Generate → download `biology-notes-cells.html` → opened offline in a fresh context → flashcards/quiz/mind map work, only the file requested, no errors. `smoke.spec.ts` export assertion updated. Ports 3001/5173 free afterwards.
- Screenshots reviewed (`e2e/screenshots/{desktop,mobile}-html-{standalone,quirks}-{summary,flashcards,flashcards-back,flashcards-review,quiz,quiz-feedback,quiz-result,mindmap,mindmap-outline,reset,hostile}.png`, `*-html-quirks-stray.png`, `*-export-html-done.png`): warm off-white, 1px lines, no shadows/gradients, system font stack, large tap targets at 375 px, no garbage text in quirks mode. Print preview checked (all panels, cards and answers listed).
- Sample: `docs/samples/biology-notes.html` (from `docs/samples/biology-notes.json`, `npm run sample:html -w server`).

## Phase 4 verification (actual output, 2026-12-15)
- `npm run typecheck` — shared, server, client, e2e: exit 0.
- `npm test`:
  - shared: `Test Files 1 passed (1) · Tests 19 passed (19)` (+3: draft schema accepts empty required text but still enforces limits/ids/answerIndex/depth; `countMindMapNodes`).
  - server: `Test Files 9 passed (9) · Tests 66 passed (66)` (unchanged; schema refactor is behaviour-preserving).
  - client: `Test Files 10 passed (10) · Tests 119 passed (119)` — new `studyEdits.test.ts` (35: every edit type incl. clipping, no-op identity, duplicate/invalid ids, topic removal clears refs, key point/choice caps, answerIndex on choice remove/move incl. removing the correct/last choice, mind map depth/children/total limits + abilities, unique `createId`s, `prepareExportData`, and a property-style test: 40 seeds × 150 random edits → always `parseStudyDataDraft`-valid and strict-valid ⇔ no issues, all 25 edit types exercised, filling flagged fields always yields exportable data; plus 20 seeds without blanks/adds always strict-valid), `ReviewEditors.test.tsx` (19: topics/key points, definitions + topic link + unlink on topic removal, flashcards, quiz choices/answer/caps, mind map add/move/remove/undo/limits, pages), `ReviewPage.test.tsx` rewritten (10: title/subject, warnings dismiss + undo, tab flags + "Show", `?section&focus` deep link, reload restores draft incl. empty fields), `ExportPage.test.tsx` (+2: edited title, issue list + links, formats blocked), `lib.test.ts` (reducer `editStudy`/`restoreStudyData`).
- `npm run lint` — 0 problems. `npm run format:check` — clean.
- `npm run build` — OK (client JS 419.8 kB / 129.1 kB gzip, was 389.4 / 120.9).
- `npm run test:e2e` — `12 passed (23.8s)`. New `e2e/editing.spec.ts` (desktop 1280×860 + mobile 375×812): seeds a draft via `page.addInitScript` (once per tab), edits flashcard 1's front, adds an empty card (footer count, "Show" focuses it and reveals both inline errors), removes it (Undo notice), sets quiz choice 3 as correct, **reloads immediately** → both edits present in the UI and in localStorage, `updatedAt` changed; export has no issue block. Second test: empties a quiz choice → Export lists "Question 1: choice 2 is empty" → link focuses the field on /review. No horizontal overflow at 375 px. Ports 3001/5173 free afterwards.
- Screenshots reviewed manually (`e2e/screenshots/{desktop,mobile}-edit-{summary,flashcards,undo,quiz,mindmap,pages}.png`, `*-export-issues.png`): warm off-white, 1px underline inputs/dividers, no cards/shadows/gradients, quiet icon buttons, single primary action, mind map node actions wrap under the label at 375 px.

## Phase 3 verification (actual output, 2026-12-15)
- `npm run typecheck` — shared, server (now incl. `scripts/`), client, e2e: exit 0.
- `npm test`:
  - shared: `Test Files 1 passed (1) · Tests 16 passed (16)`
  - server: `Test Files 9 passed (9) · Tests 66 passed (66)` — new: `prepare.test.ts` (magic bytes, sharp resize/flatten/EXIF auto-rotate + metadata strip, PDF page count, encrypted/corrupt PDF, page + inline limits, mismatch), `normalize.test.ts` (clean + messy realistic AI JSON, missing pages, clipping/caps, title fallback, mind map roots/cycles/depth/children/total), `gemini.test.ts` (request parts/order/mime/config without network, response parsing/blocks/truncation, provider error mapping 429→quota, key redaction, timeout, abort), `quota.test.ts`, `process-route.test.ts` (supertest: JPEG+PNG+PDF → schema-valid StudyData in page order, spoofed `.jpg` 415, too many files 400, too large 413, >50 pages 400, encrypted/corrupt PDF 400, no files / wrong field 400, no key 503, quota error 429, timeout/blocked/upstream 502, invalid AI output 502, per-IP rate limit 429, daily quota 429).
  - client: `Test Files 8 passed (8) · Tests 57 passed (57)` (+4: server message for 413/415/502 and fallbacks).
- `npm run lint` — 0 problems. `npm run format:check` — clean.
- `npm run build` — OK (client bundle unchanged: 389.4 kB JS / 120.9 kB gzip).
- `npm run test:e2e` — `8 passed (17.8s)`; the process step now hits the real `/api/process` through the Vite proxy and shows "Reading notes isn’t set up on this server yet" (no key). Ports 3001/5173 free afterwards.
- Manual, built server (`NODE_ENV=production node server/dist/index.js`, port 3099, stopped by PID afterwards):
  - no key, real PNG → `503 {"error":{"code":"AI_NOT_CONFIGURED",...}}`
  - dummy key (rejection happens before any Gemini call): text file as `fake.jpg` → `415 “fake.jpg” isn’t a JPG, PNG or PDF file.`; PNG sent as `scan.pdf` → `415 “scan.pdf” doesn’t match its file type…`
- `npm run smoke:ai -w server` → `smoke:ai skipped: GEMINI_API_KEY is not set`.
- **Not verified:** a live Gemini extraction (no `GEMINI_API_KEY` in this environment). The real provider is typechecked against `@google/genai` 3.9 typings and unit-tested with a fake SDK client; run `npm run smoke:ai -w server` once a key is available.

## Phase 2 verification (actual output, 2026-12-15)
- `npm run typecheck` — shared, server, client, e2e: exit 0, no errors.
- `npm test`:
  - shared: `Test Files 1 passed (1) · Tests 16 passed (16)`
  - server: `Test Files 4 passed (4) · Tests 16 passed (16)` (new: `config-route.test.ts`)
  - client: `Test Files 8 passed (8) · Tests 53 passed (53)` (App, HomePage, PreviewPage, ProcessingFlow, ReviewPage, ExportPage, api, lib)
- `npm run lint` — 0 problems (`--max-warnings=0`). `npm run format:check` — clean.
- `npm run build` — OK. Client: main JS 389.3 kB (120.9 kB gzip; zod now in client via shared), lazy pdfjs chunk 444.3 kB (133.6 kB gzip), bundled `pdf.worker.min` 1.27 MB asset, CSS 20.6 kB.
- `npm run test:e2e` — `8 passed (16.3s)`: home renders + no horizontal overflow + keyboard focus on primary button; unsupported file rejected inline; real PNG + 2-page PDF uploaded → /preview with image thumbnail and pdfjs-rendered PDF thumbnail (`PDF · 2 pages`, `2 files · 3 pages`), keyboard reorder, "Process notes" → honest 404 error state with Try again; review/export render a seeded draft, unavailable formats disabled. Each at 1280×860 and 375×812. Playwright's webServer started and stopped `npm run dev`; ports 5173/3001 verified free afterwards.
- Screenshots reviewed manually (`e2e/screenshots/{desktop,mobile}-{home,home-focus,preview,process-error,review,export}.png`, gitignored): warm off-white, 1px borders, no gradients/shadows/cards, single primary action per screen, header steps fit at 375px.

## Phase 1 verification (actual output, 2026-12-15)
- `npm install` — added 364 packages, 0 vulnerabilities (npm warned that esbuild's postinstall is not in `allowScripts`; tsx/Vite work regardless).
- `npm run typecheck` — shared, server, client: no errors.
- `npm test`:
  - shared: `Test Files 1 passed (1) · Tests 16 passed (16)`
  - server: `Test Files 3 passed (3) · Tests 14 passed (14)`
  - client: `Test Files 1 passed (1) · Tests 5 passed (5)`
- `npm run lint` — eslint, 0 problems (`--max-warnings=0`). `prettier --check .` — clean.
- `npm run build` — shared + server tsc OK; client `vite build` OK (JS 262.5 kB / 83.8 kB gzip, CSS 8.8 kB, Inter woff2 subsets bundled).
- Built server `NODE_ENV=production node server/dist/index.js` → `GET /api/health` 200 `{"status":"ok","aiConfigured":false,"version":"0.1.0"}`; `GET /api/nope` 404 `{"error":{"code":"NOT_FOUND",...}}`.
- `npm run dev` → Vite :5173 serves index (200), `/review` SPA route (200); `GET http://localhost:5173/api/health` proxied → 200 with the health JSON.

## Known issues
- notes.jpg: readers outside this Windows machine (macOS Preview/Archive Utility, Adobe Reader, Firefox, phones) are unverified. Some mail/chat apps re-encode or strip JPEGs (e.g. messaging apps that recompress photos) — that destroys the HTML/PDF/ZIP layers; send it as a file/document. Renaming is awkward on phones.
- The PDF layer of notes.jpg opens in browsers' viewers only when the file has a `.pdf` name (by design: content-sniffing as JPEG wins otherwise).
- A max-size document takes ~26 s to build on this machine (PDF + DOCX rendering dominate); the export routes are still not rate-limited (Phase 9).
- PDF: characters Inter lacks (CJK, emoji, other scripts) are shown as `?` or dropped, with a note on page 1 (D59).
- The Word COM test (`docx-word.test.ts`) runs on every `npm test` where Word is installed (~10–20 s); it kills only WINWORD processes it started.
- Export routes have no rate limit yet (PDF/DOCX generation is CPU work) — Phase 9.
- Live Gemini quality verified on only 3 requests (docs/LIVE-AI-RESULTS.md); real Taglish handwriting and [unclear] marking on poor photos remain untested.
- Quota/rate-limit counters are in memory per process (not hardened in Phase 8 — moved to Phase 9).
- Import returns originals as base64 inside JSON (≤ 30 MB raw by default): large notes.jpg files with many photos make a big response; originals beyond the cap are reported as omitted.
- Only the restored *study data* survives a reload of an opened session; restored originals (like uploaded files) are lost on reload (D23).
- Merge: a same-title topic gains the new key points (additive); same-label mind-map branches merge. Different wording of the same fact is not detected as a duplicate.
- Upload is buffered in memory: worst case `MAX_FILES × MAX_FILE_MB` (100 MB default) per request.
- Files are not persisted across reloads (by design, D23); only the StudyData draft is.
- pdf.worker is 1.27 MB (served only when a PDF is added).
- Removing the correct quiz choice marks choice 1 as correct (announced, undoable) — the student should re-check the answer.
- Key points / choices are keyed by index (they have no ids), so an inline "can't be empty" state can shift to the neighbouring row after a removal (cosmetic).
- No `GEMINI_API_KEY` in the dev environment → live AI extraction cannot be verified locally; covered by fake-provider/fake-SDK tests.
