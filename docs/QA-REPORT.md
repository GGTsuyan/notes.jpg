# QA report: study companion branch (`study-companion`)

Date: 2026-12-21. Scope: the uncommitted work on this branch (IndexedDB originals + draft
recovery + import preview, study hub, flashcard and quiz sessions, page-by-page source check,
Review search, interactive mind map, focus timer, workflow refinements in docs/UX-AUDIT.md).
Server AI code, the provider chain, quotas, privacy text, export formats and the polyglot were
out of scope and not changed.

## Environment actually used

- Linux container, Node from the repo's toolchain, timezone UTC (`date +%z` = `+0000`).
- **Browsers run: Chromium only.** Firefox and WebKit binaries aren't installed, so every
  Playwright run used `E2E_BROWSERS=chromium`.
- Playwright 1.66 expects Chromium build 1259; the machine has build 1243 (Chrome for Testing
  158.0.8127.88) under `/opt/pw-browsers`. Nothing was installed. Runs pointed
  `PLAYWRIGHT_BROWSERS_PATH` at a scratch folder whose `chromium-1259` /
  `chromium_headless_shell-1259` entries are symlinks to the 1243 builds.
- Viewports: Playwright project `desktop` (1280×860) and project `mobile` (375×812, DPR 2,
  `isMobile`, `hasTouch`; this is Chromium emulation, not iOS Safari). `production.spec.ts`'s
  responsive test also covers 375, 768 and 1280 in the desktop project.
- No Gemini or Cloudflare keys: `/api/process` is mocked with `page.route` wherever an answer is
  needed. Export and import hit the real production server (`node server/dist/index.js`).

## Command results (final run, in order, one at a time)

| Command | Result |
| --- | --- |
| `npm run typecheck` | exit 0 (shared, server + interop, client, e2e) |
| `npm run lint` | exit 0, 0 warnings |
| `npm test` | exit 0. shared: 5 files, **96 passed**. server: 22 files passed + 1 skipped, **261 passed, 4 skipped**. client: 28 files, **310 passed** |
| `npm run build` | exit 0 (Vite's usual >500 kB chunk warning only) |
| `npm run check:bundle` | exit 0: `check:bundle OK — 25 files in client/dist, no API key, no GEMINI_API_KEY, no server env` |
| `E2E_BROWSERS=chromium npx playwright test --trace off` | exit 0: **97 passed, 1 skipped, 0 failed** (98 tests, projects desktop + mobile). The skip is by design: the responsive test runs only in the desktop project |
| `npm run test:polyglot -- --no-headed` | exit 1: **12 passed, 2 failed, 10 skipped**. Both failures are pre-existing and environment-dependent (see Q1 and Q2). With `TZ=Asia/Manila`: 13 passed, 1 failed (Q2 only), 10 skipped |

Required export/import/polyglot specs in the final E2E run (desktop + mobile):
export-jpg 2/2, import 4/4, html-export 20/20, export-html 2/2, export-formats 4/4, all passing.
The new study.spec 20/20 passes.

Before any fix, the existing E2E suite gave **70 passed, 7 failed, 1 skipped**. All 7 came from the
branch's new import preview (see B4).

## New and changed tests

- **`e2e/study.spec.ts` (new, 10 tests × 2 projects):**
  - **Full journey:** upload the PNG + 2-page PDF fixtures → preview → process (mocked) → Review.
    Search "chloroplast" (4 results) and open the flashcard result (tab switches, the card opens, the field is focused), then edit it. Then:
    - Hub counts.
    - Flashcards (due mode): flip, Know it / Still learning, completion counts 3/2/1, "Review still learning", completion again.
    - Quiz: Check is disabled until a choice; changing a selection doesn't submit; wrong-answer feedback with explanation, "Your answer" and "Correct answer"; no explanation block when the question has none; running score; results 1 of 2; "To go over"; retake incorrect → 1 of 1, no retake button.
    - Hub progress: Know it, Still learning, Not studied, attempts, best and latest score, Needs more work.
    - **Reload:** hub progress, draft and edited card are kept, and the Pages tab shows the **original PNG and the rendered PDF page 3** (no placeholder). A page-text search result opens page 3 in the page-by-page view.
    - Export `biology-notes.jpg` (real server). Change the title. Reopen via Home: the import preview shows title, counts, "2 original pages" and the current title → Replace → "2 original pages were restored", the edits are back, `createdAt` is unchanged, the progress key is unchanged and hub progress is identical. The replaced draft is offered for recovery.
    - No horizontal overflow on /review, /study, /study/flashcards, /study/quiz and the import preview (checked in both projects).
    - Zero console errors, page errors or CSP violations.
  - **Keyboard only:** flashcards with Space, Enter, ← →, 1/2/k; marks are ignored before the flip; the completion heading takes focus; Tab → "Review still learning" → Enter → Space works (regression for B1). Quiz with number keys, Enter to check and continue; out-of-range keys are ignored; Tab → Retake incorrect → Enter.
  - **Empty set:** the hub message, "No flashcards to study yet" and "No quiz questions yet", and the "Add questions" link to `/review?section=quiz`. Cards but no progress: the "No cards marked still learning" and "No incorrect answers to retake" states and their buttons.
  - **Large set via the mocked response:** 300 flashcards, 200 questions, 200 definitions, 50 topics, 50 pages and a 295-node mind map. The tabs, search, Pages, map, hub, 20 marked cards, 10 answered questions and the progress reload all stay within generous time limits (3 s per view, 10 s per batch), with no overflow and no errors.
  - **Failed processing:** a JSON 502 `AI_ERROR` shows the message plus "Your pages are still here…" and the thumbnails stay. "Try again" sends again (that attempt fails too). A **reload stays on /preview with the uploads** (regression for B2), then processing succeeds.
  - **Storage failure:** `Storage.prototype.setItem` throws via `addInitScript`. The draft falls back to IndexedDB (Review says it's saved). The session and hub show the progress warnings, counts are kept for the tab, and the focus timer still runs. A reload stays on /study with the draft (B2), and the unsaved progress is gone, as the corrected warning now says (B3).
  - **Mind map:** Explore map, zoom in/out/Fit change the scale, select a concept (path, branches), fold/expand from the panel, keyboard Enter selects and Space folds, "Edit in outline" focuses the outline field.
  - **Focus timer (`page.clock`):** start → 24:55, pause holds for 30 s, resume → 24:45, reset → 25:00 with Reset disabled, short break 05:00, and a full 25-minute session completes and is recorded (1 session, 25 minutes in Activity).
- `client/test/FlashcardsStudy.test.tsx`: +1 test (B1 regression; it fails without the fix).
- `client/test/restoreRedirect.test.tsx` (new, 8 tests): B2 regression for /review, /study,
  /study/flashcards, /study/quiz, /export, /add-pages and /preview, plus "still redirects home when
  nothing is stored". 7 of the 8 fail without the fix.
- `e2e/import.spec.ts`, `e2e/production.spec.ts`: updated to the branch's intended import flow and
  its IndexedDB persistence (B4, B5).

## Bugs found

### B1: keyboard focus lands on a disabled button after "Review still learning" or "Restart" (High for keyboard users). **Fixed**

- Steps: /study/flashcards → finish a session with the keyboard (Space, then 1/2) → Tab to
  "Review still learning (n)" (or "Restart") → Enter → press Space.
- Expected: the first card of the new run has focus; Space flips it.
- Actual: focus sits on the disabled "Previous" button. React reused the completion panel's
  button DOM node for "Previous". Space and the shortcut keys did nothing (the handler skips
  button targets), and the next key press dropped focus to `<body>`.
- Fix: `client/src/components/study/FlashcardSession.tsx` gives the completion panel and the
  session view distinct `key`s (`"done"` / `"session"`), so React remounts them and the existing
  focus effect moves focus to the card. The quiz wasn't affected: its focus effect always moves focus.

### B2: a reload or deep link redirects Home when the session lives only in IndexedDB (Medium). **Fixed**

- Steps:
  1. Make localStorage writes fail (full quota), or have uploads but no draft yet.
  2. Process notes, or just upload on /preview.
  3. Reload /review, /study, /study/flashcards, /study/quiz, /export, /add-pages or /preview.
- Expected: the same page, with the draft or the uploads restored from IndexedDB.
- Actual: the first render has no `studyData` (or no files). The page's
  `<Navigate to="/">` fires before the async IndexedDB restore finishes. The data isn't lost
  (Home shows "Continue…"), but the student loses their place, and every reload in that state
  lands on Home. This is exactly the localStorage-full case the IndexedDB fallback exists for.
- Fix: `client/src/state/context.ts` adds `restoring: boolean` to `SessionApi`.
  `client/src/state/SessionProvider.tsx` makes it true only while the startup IndexedDB read is
  pending (`restore && store !== null`) and clears it on success, when IndexedDB is dead and on
  unavailable. Pages render nothing instead of redirecting while `restoring`:
  `ReviewPage.tsx`, `StudyPage.tsx`, `study/FlashcardsStudyPage.tsx`, `study/QuizStudyPage.tsx`,
  `ExportPage.tsx`, `AddPagesPage.tsx`, `PreviewPage.tsx`. The normal path (draft in localStorage)
  is unchanged: it renders on the first frame as before. With an empty store they still redirect.

### B3: the "progress can't be saved" copy promised more than it does (Low). **Fixed**

- Steps: localStorage writes fail → mark a card → read the warning → reload.
- Expected: the warning matches what happens.
- Actual: it said progress "lasts until this tab is closed" / "until you close this tab", but a
  reload also loses it (it's in-memory only). The session pages also used a straight apostrophe
  ("can't") where the rest of the app uses ’.
- Fix: copy only. `StudyPage.tsx`, `study/FlashcardsStudyPage.tsx` and `study/QuizStudyPage.tsx` now say "…It lasts until you reload or close this page." and use "can’t".

### B4: existing E2E specs out of date with the new import preview (branch-caused, test-only). **Fixed in tests**

- The branch reads the export first (one `/api/import`) and shows an import preview with "Replace
  current notes". It used to show "Replace and open" and import only after confirming. 7 tests
  failed: import.spec ×2 (×2 projects), production.spec core workflow ×2, and production.spec responsive.
- `e2e/import.spec.ts`: new button name; `/api/import` is called once before Replace, the URL
  stays `/` and the preview lists "1 original page"; a normal photo is now refused straight
  away (no preview).
- `e2e/production.spec.ts`: new button name and a preview check ("2 original pages"). The
  responsive test used a 1-byte fake `other.jpg` to reach the confirm card; that now (correctly)
  fails to read, so it opens the real `study-jpg.html` fixture instead.

### B5: the responsive E2E test didn't reset IndexedDB between widths (branch-caused, test-only). **Fixed in tests**

- The test reset between widths with `localStorage.clear()`. The uploads are now persisted in
  IndexedDB, so the second width started with the previous uploads restored, the re-upload was
  skipped as duplicates and Home stayed put. The test now also deletes the `notesjpg` database
  (the app closes its connection on `versionchange`, so the delete isn't blocked).

### Q1: notes.jpg bytes depend on the server's time zone (pre-existing, not fixed). **Open**

- `npm run test:polyglot` → "docs/samples/biology-notes.jpg differs from a fresh build".
- Cause: `server/src/exports/zip.ts` builds DOS timestamps with local-time getters
  (`getFullYear/getHours/…`). Only `notes.docx`'s inner zip headers differ: 17:30 in the
  committed sample (built in UTC+8) against 09:30 here (UTC). The XML parts are identical and two
  fresh builds are byte-identical. With `TZ=Asia/Manila` the check passes. `server/src` isn't
  touched on this branch.
- Suggested: use the `getUTC*` getters (this changes the bytes of every export once, so the sample needs regenerating). It wasn't
  changed here because it alters export output.

### Q2: the polyglot script's "extracted study-guide.html + reviewer.pdf valid" fails off Windows (pre-existing, not fixed). **Open**

- That check reads `<work>/tar/`, which only the Windows `tar.exe` step creates. On Linux that
  step is skipped ("tar.exe not found"), so the check fails with ENOENT rather than skipping.
  Suggested: skip it when the tar step didn't run, or extract with Python/the own reader instead.

## Coverage gaps found (before this change)

- No E2E coverage for /study, /study/flashcards and /study/quiz, Review search, the interactive
  mind map, the focus timer, persistence of originals in IndexedDB across a reload, storage
  failure, a schema-cap-sized notes set, or progress surviving export → reopen. All are now
  covered by study.spec.
- The existing import/production specs still asserted the old "Replace and open" flow.
- No test reloaded a deep link while the session was only in IndexedDB (B2).

## Known limitations observed (not bugs in this change)

- After reopening a notes.jpg, the restored originals are named `page-N.<ext>`. The page-by-page
  view matches by `sourceName` (e.g. `notes-page.png`), so it shows "Original photo not available
  in this session" even though the photos are in the session and in the next export. This is
  documented in `client/src/lib/sourcePages.ts`; it was found by reading the code, and the journey
  test doesn't assert it either way.
- UX-AUDIT items marked "Lead" (e.g. U1: Home stays put when some files are duplicates) are unchanged.

## Not verified

- Firefox, WebKit/Safari, real iOS and Android devices, and Edge (not installed).
- Headed PDF viewers (`--no-headed`), Windows-only ZIP/JPEG readers, 7-Zip, Acrobat.
- Touch gestures end to end: flashcard swipe, mind map drag-pan and pinch-zoom (unit-tested
  only where tests exist). Wheel zoom on the map.
- The focus timer over real wall-clock time, in a background or throttled tab, across a reload
  mid-run, and syncing across tabs. Progress and timer sync across tabs.
- An IndexedDB quota failure for the originals (`originalsSave: 'failed'`) and IndexedDB being unavailable, in a real browser.
- Large-set responsiveness was checked against generous wall-clock limits only, not with a
  performance profile on a low-end device.
- Screen-reader output (live regions were read from the DOM, not with a screen reader).

---

# Final QA pass before deploy: 2026-12-21 (second run)

Scope: the five fixes made after the QA above and still uncommitted on `study-companion`:
(1) math shown as readable text in every study surface, search and the mind map; (2) Review
fields show rendered math until focused, and the 375 px action bar wraps; (3) originals restored
from an export are matched to pages by position; (4) photo rotation in a worker, undo for page
removal (also multi-select), and the content-fingerprint duplicate check; (5) UTC ZIP timestamps,
regenerated `docs/samples`, Linux extraction in the polyglot script and the docs. Same
environment as above (Chromium build 1243 behind the scratch `PLAYWRIGHT_BROWSERS_PATH`
symlinks, UTC container, `/api/process` mocked, real production server for export/import).

## What was reviewed in the diff

- **TextField rendered/edit toggle** (`review/fields.tsx`): same `id` on the input in both
  states (so `focusField`, search results, issue links and labels still reach it); the rendered
  view is `aria-hidden` and the input carries a "Shows as: …" description; tap → focus with the
  caret at the end; Escape → rendered view, Enter/Space/F2 → back to editing; typing, autosave
  and native undo act on the same controlled input. **IME composition: bug F1 below.**
- **Rotation**: `rotate.worker.ts` is bundled as a same-origin file
  (`dist/assets/rotate.worker-*.js`), the same way as `shrink.worker`, so the server's
  `worker-src 'self'` / `script-src 'self'` allow it; no CSP violation was logged in any run.
  One image at a time (a promise queue), the decoded bitmap is closed before encoding and the
  canvas is zeroed afterwards; canvas capped at 16.7 MP for iOS. EXIF orientation is applied on
  decode (`imageOrientation: 'from-image'`) and the re-encoded JPEG has none, so the result is
  upright once. PNG stays PNG with alpha (no white fill); JPEG is drawn on white. A page removed
  or changed while turning is left alone (`replaceFile(id, turned, ifFile)`).
- **Undo timers / object URLs**: removed pages keep their URLs until the undo window closes
  (timeout, another removal, any change to the pages, processing, leaving Preview, opening an
  export, provider unmount); undo puts the same ids and URLs back, so nothing is revoked early.
  Covered by `previewTools.test.tsx`.
- **Fingerprint**: only same-size, same-type files are read (first and last 64 KB, SHA-256),
  cached per `File`. **Quick repeated picks: bug F2 below.**
- **Originals positional mapping** (`sourcePages.ts`): refuses on any count or kind mismatch;
  omitted (too large) originals leave a gap without shifting the others; records saved before
  the `importedIndex/importedTotal` fields existed fall back to `page-N` names in order. The new
  fields are optional in `isStoredOriginal`, so older IndexedDB records still load.
- **UTC timestamps**: `dosDateTime` uses the `getUTC*` getters. The polyglot check that the
  committed `docs/samples/biology-notes.jpg` is byte-identical to a fresh build passes in UTC
  **and with `TZ=Asia/Manila`**; Python `zipfile`, Info-ZIP `unzip` and the own reader accept
  the ZIP, pdf.js/pdf-lib the PDF, and the E2E DOCX export checks pass.

## Bugs found and fixed

### F1: Escape that cancels an IME candidate list hides the field being typed in (Medium). **Fixed**

- Steps: Review → a field with math (e.g. a quiz choice with `$3^{\text{rd}}$`) → focus it →
  type with a Japanese/Chinese/Korean IME (or Android Gboard composition) → press Escape to
  cancel the candidates.
- Expected: the IME cancels; the field stays open for typing.
- Actual: the field's Escape handler ran during the composition and switched to the rendered
  view, so the input became visually hidden mid-word (Enter/Space were also intercepted while
  "escaped").
- Fix: `client/src/components/review/fields.tsx`: the key handler returns early while
  `nativeEvent.isComposing` (or `keyCode === 229`). This also stops single-line fields from
  swallowing the Enter that confirms an IME word (the old `preventDefault` ran during composition
  too; newlines are still stripped in `onChange`).
- Test: `client/test/mathField.test.tsx` "Escape or Enter while composing (IME) leaves the field
  open" (fails without the fix).

### F2: two quick picks of the same photo can both be added (Low–Medium). **Fixed**

- Steps: Preview → pick a photo whose size matches a page already there (so the content check
  reads bytes) → pick the same photo again before the first check finishes (fast double drop,
  or a second picker result arriving immediately).
- Expected: the photo is added once; the second pick says it was already added.
- Actual: both picks were validated against the same (stale) page list while the async
  fingerprint ran, so both were accepted: 3 pages instead of 2. The same window could also
  overshoot the 10-file limit. Before this branch Preview validated synchronously; Home and
  Add pages already awaited `splitExports`, and the fingerprint lengthened the window.
- Fix: new `client/src/lib/useSerialAdd.ts` (a small hook that runs additions one after
  another and counts files added by an earlier job before React re-renders). Used by
  `client/src/pages/PreviewPage.tsx`, `HomePage.tsx` and `AddPagesPage.tsx` around their
  existing validate-then-add code.
- Test: `client/test/previewTools.test.tsx` "adds the same photo only once when it is picked
  twice in a row" (fails without the fix: 3 pages).

No other branch-caused failures: every command and spec below passed before and after these
two fixes.

## Command results (in order, one at a time, after the fixes)

| Command | Result |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0, 0 warnings |
| `npm test` | exit 0. shared: 5 files, **96 passed**. server: 22 files + 1 skipped, **262 passed, 4 skipped**. client: 33 files, **362 passed** |
| `npx prettier --check .` | exit 1, 7 files: `docs/samples/engineering-notes.json`, `render.yaml`, `server/src/exports/html-template/app.js`, `server/src/exports/math.ts`, `server/src/exports/omml.ts`, `server/src/exports/pdf.ts`, `server/test/math-export.test.ts`. **All 7 are unchanged on this branch and fail the same check on `main`** (`git show main:<file> \| npx prettier --stdin-filepath <file> --check`). Every file this branch touches passes |
| `npm run build` | exit 0 (Vite's >500 kB chunk warning only); `rotate.worker-*.js` 1.48 kB next to `shrink.worker-*.js` |
| `npm run check:bundle` | exit 0: `check:bundle OK — 27 files in client/dist, no API key, no GEMINI_API_KEY, no server env` |
| `E2E_BROWSERS=chromium npx playwright test --trace off` | exit 0: **105 passed, 1 skipped, 0 failed** (106 tests, desktop + mobile; the skip is the desktop-only responsive test in the mobile project) |
| `npm run test:polyglot -- --no-headed` | exit 0: **15 passed, 0 failed, 10 skipped** (Windows/Edge/7-Zip/headed viewers). Q1 and Q2 from the first run are resolved: the sample is byte-identical (also with `TZ=Asia/Manila`), and the extracted-files check now uses Info-ZIP `unzip` on Linux |

## Manual drive (production build, Chromium, 375 px mobile and 1280 px desktop, DPR 1)

A temporary spec (deleted afterwards) mocked `/api/process` with a set using `$2^{\text{nd}}$`,
`$3^{\text{rd}}$` and `$\frac{1}{2}mv^2$` in page text, topic title/summary/key point,
definition term and text, flashcards, quiz question, choices and explanation, and a mind-map
node. Flow: upload PNG + 2-page PDF → rotate the PNG (600×800 → 800×600) → process → Review
(no `$`, `\text` or `\frac` visible in any tab) → tap a rendered choice: source + hint + preview,
type " (S3)", Tab out: rendered again with the edit → search "2nd": 12 matches, rendered →
flashcards (flip, Know it) → quiz (wrong answer, feedback, results) → hub → reload (progress,
draft and the **rotated** original kept: 800 px wide) → export notes.jpg (real server) → reopen
→ import preview → Replace → Pages tab: originals of pages 1, 2 and 3 all shown (no "not
available"), the edited choice is back → mind map (outline and Explore map) → page text.
Both projects passed with **no console errors, page errors or CSP violations** and no
horizontal overflow.

Screenshots: `/tmp/claude-0/s/114636099666/scratchpad/shots/final-{desktop,mobile}-NN-*.png`
(01 preview rotated … 20 pages text). Looked at: no clipped text, squeezed columns, overflow or
raw LaTeX. The 375 px search list is drawn above the fixed action bar (checked with a viewport
screenshot; full-page screenshots draw sticky bars mid-page, which is a capture artifact).

## Still unverified

- Firefox, WebKit/Safari, Edge, real iOS and Android devices (not installed). In particular:
  rotation on iOS Safari (OffscreenCanvas 2D fallback path), real IME input on phones (only
  simulated with composition events in jsdom), and the iPhone photo picker's repeat-pick
  behaviour that the fingerprint targets.
- Rotation of very large photos (> 16.7 MP) and its memory use on a low-end phone.
- Headed PDF viewers, Windows ZIP/JPEG readers, 7-Zip, Word opening the regenerated DOCX.
- Everything listed under "Not verified" in the first run still applies.
