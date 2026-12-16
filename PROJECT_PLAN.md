# notes.jpg — Project Plan

**Tagline:** Your notes. Different ways to study.

A student uploads photos of handwritten notes, screenshots, scans or PDFs. The app reads them
(one Gemini Flash-Lite request per upload session), lets the student review/edit the structured
result, and generates portable study files. **The file is the product** — no account needed.

## FLAGSHIP: one `.jpg` that is also `.html`, `.pdf` and `.zip` (revised 2026-12-15)

The product's main download is **a single file, `biology-notes.jpg`**. It is a genuine polyglot:

| Rename to | What the user gets |
|---|---|
| `.jpg` (as downloaded) | A valid JPEG: a clean cover card (title, topics, "Rename to .html · .pdf · .zip") |
| `.html` | The full offline interactive study guide (Summary / Flashcards / Quiz / Mind Map) |
| `.pdf`  | The printable reviewer |
| `.zip`  | The complete package: `study-guide.html`, `reviewer.pdf`, `notes.docx`, `study-data.json`, `flashcards.csv`, `quiz.csv`, `originals/*` |

No conversion happens on rename: the same bytes are valid in every format. Feasibility was proven by a spike
(`docs/spikes/polyglot-spike.mjs`, verified 2026-12-15): JPEG decoded by sharp + Windows GDI+; HTML ran offline in
Chromium via `file://`; PDF parsed by pdf.js and rendered in Microsoft Edge's PDF viewer; ZIP listed/extracted by
Windows Explorer (Shell zipfldr), .NET ZipFile, Python zipfile and Windows `tar.exe`.

**Byte layout** (see DECISIONS D43–D50):
```
FF D8                                   JPEG SOI
FF FE len  COM: <!DOCTYPE html><html><head><meta charset="utf-8"><!--\n%PDF-1.7\n%âãÏÓ\n
           (rest of the cover JPEG: DQT/SOF/DHT/SOS/scan data, APPn removed)   FF D9  EOI
-->  …full HTML study app (title, CSP, style, embedded JSON, script)… </html>  <!--
PDF objects (offsets rewritten relative to the %PDF header)
ZIP local entries + central directory (absolute offsets)
ZIP EOCD whose comment = PDF xref table + trailer + startxref + %%EOF
```
Separate single-format downloads (`.html`, `.pdf`, `.docx`, `.zip`, original images) stay available as secondary options.
Re-uploading the `.jpg` (or the `.html`) restores the editor **without AI** (embedded JSON is extracted, never executed).

## Outputs (all genuine files — never fake conversions)
| Format | Content |
|---|---|
| **`.jpg` (flagship)** | Polyglot described above |
| `.html` | Self-contained interactive study guide |
| `.pdf`  | Printable reviewer |
| `.docx` | Editable Word document |
| `.zip`  | Package (contents above) |
| originals | The user's uploaded images, unchanged |

## Architecture
```
notes-jpg/              npm workspaces monorepo
  shared/               Zod schemas + TS types (StudyData, export schema version) — used by client & server
  server/               Node + Express + TypeScript
    src/routes/         /api/health, /api/process, /api/export/:format, /api/import
    src/ai/             Gemini provider (interface + real impl + test fake)
    src/exports/        html, pdf, docx, zip, csv, json generators (plain code, no AI)
    src/middleware/     upload (multer memory), validation, rate limit, errors
  client/               React + TS + Vite + Tailwind + lucide-react
  docs/                 deployment, privacy, API setup
  e2e/ or tests         Playwright browser tests (offline HTML, core flow)
```
- No database in v1; no auth; no permanent storage. Keep data model portable for later Supabase.
- Gemini API key is **server-side only** (`GEMINI_API_KEY`). Missing key → graceful 503 with clear message.
- AI is used ONLY for extraction from new pages. Never for editing, reopening, or generating any file.

## Data model (shared/)
`StudyData` (versioned, `schemaVersion: 1`):
- `title`, `subject?`, `language` hints, `createdAt`, `updatedAt`
- `pages[]`: `{ id, sourceName, extractedText, confidence: high|medium|low, unclearSegments[] }`
- `topics[]`: `{ id, title, summary, keyPoints[] }`
- `definitions[]`: `{ id, term, definition, topicId? }`
- `flashcards[]`: `{ id, front, back, topicId? }`
- `quiz[]`: `{ id, question, choices[2..6], answerIndex, explanation, topicId? }`
- `mindMap`: tree `{ id, label, children[] }`
- `warnings[]`: uncertain extraction / unreadable notices
All strings length-limited; IDs are short strings; validated with Zod everywhere (AI output, import, export input).

## Design direction (strict)
Minimal premium file utility (Linear / Apple / Raycast). Warm off-white bg (#FAFAF8-ish), black/dark-gray
type, subtle gray 1px borders, generous whitespace, Inter/Geist (bundled locally via @fontsource, no CDN),
lucide line icons, subtle transitions, excellent mobile. AVOID gradients, heavy shadows, glassmorphism,
dashboard cards, over-rounded containers, illustrations, sidebars, stats, chat UIs, decoration.

Homepage: centered; logo `notes.jpg`; headline “Your notes, ready to study.”; sub “Turn your handwritten
notes into useful study materials.”; drag & drop + browse; JPG/PNG/PDF; one primary button.
Also: a quiet secondary link “Open a notes.jpg file” for import (Phase 7).

Workflow (one primary action per screen): Upload → Preview pages → Process → Review & edit → Choose format → Generate → Download.

## Phases & acceptance criteria
1. **Foundation** — monorepo, React/Vite/Tailwind client, Express/TS server, shared Zod schemas, env config,
   error handling, routing, ESLint, Vitest, README. ✅ client runs, server runs, `/api/health` works, build succeeds, tests pass.
2. **Minimal UI** — homepage, upload area, file preview, page management (reorder/remove/add), processing states,
   review editor shell, export selection, responsive. ✅ all screens work, no fake buttons, mobile+desktop, design rules followed.
3. **Upload & AI engine** — multer upload, magic-byte signature validation, size/page limits, image compression (sharp),
   PDF page counting/handling, Gemini integration with structured JSON schema, Zod validation, quota/err handling,
   unreadable-content flagging, EN/Filipino support. ✅ real files processed (with key), valid data returned, key server-side, quota handled.
4. **Content editing** — editors for topics, summaries, key points, definitions, flashcards, quiz, mind map; add/remove/reorder.
   ✅ edits preserved (state + localStorage draft), exports use edited content, no AI calls.
5. **HTML study app** — the offline study guide that becomes the `.html` layer of the polyglot: 4 tabs, inline CSS/JS,
   embedded validated JSON, no external requests, flashcards (flip, nav, shuffle, known/review), quiz (MCQ, instant
   feedback, explanation, score, retry), visual mind map, localStorage progress, schema version. Must render correctly
   even in quirks mode (the polyglot puts 6 JPEG bytes before the doctype). ✅ Playwright offline test (file://, network blocked) passes.
6. **Content formats** — PDF reviewer, DOCX, CSV, JSON, package ZIP contents. The PDF writer must emit a classic xref table
   (no xref/object streams) so it can be relocated into the polyglot. ✅ files validated programmatically.
7. **notes.jpg polyglot (flagship)** — cover JPEG generator + polyglot assembler + verifier; `/api/export/jpg` returns
   `<slug>.jpg`; Export screen leads with the single `.jpg` download and explains renaming; other formats secondary.
   ✅ the downloaded `.jpg` is verified as JPEG (sharp), HTML (Chromium file://, offline, all tabs), PDF (pdf.js + Edge
   viewer), ZIP (Explorer zipfldr, .NET, Python, tar.exe) in automated tests; collision guard (`-->`) tested.
8. **Import & extension** — re-upload the notes.jpg `.jpg` (or `.html`): detect the embedded data, extract JSON without
   executing anything, validate, restore editor, add new pages processed incrementally (only new pages to AI), merge,
   new export with a new filename. ✅ reopen uses zero AI calls, existing data intact.
9. **Security/testing/optimization** — rate limiting, daily quota, upload limits, temp cleanup, validation, HTML escaping,
   sanitization, CSP/helmet, key protection, error states, perf. ✅ e2e core workflow passes, no critical security issues.
10. **Deployment prep** — production build (server serves client dist), env docs, hosting guide, Gemini setup, privacy notice,
   user-facing limitations (incl. which apps open which renamed format). Do not claim deployment happened.

## Cost & privacy
₱0 target using Gemini free tier. Never claim unlimited processing. Limits: max files/pages per request, max bytes,
per-IP rate limit, global daily quota, graceful 429 handling. Users are told notes are sent to Google's Gemini API
(free tier data may be used by Google to improve products — see docs/PRIVACY.md). No permanent storage.
