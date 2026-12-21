# UX audit: upload → preview → processing → review → study → export → reopen

Scope: the client at 375 px (iPhone SE/mini width) and 1280 px desktop, read from the code and
checked in Chromium against the built server (`node server/dist/index.js`, no API key, with
`/api/process` mocked for slow and failing runs). No horizontal overflow on Preview or Export at
either width.

Severity: **High** = blocks or misleads; **Medium** = slows people down or causes doubt;
**Low** = polish. Status: **Fixed** (Part B, this change) · **Lead** (files owned by the lead:
Home, Review, Layout, state, study) · **Skipped** (with the reason).

## Upload (Home)

| #   | Sev    | Friction                                                                                                                                                                        | Recommendation                                                                                                                                   | Status |
| --- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| U1  | Medium | If any picked file is refused (e.g. one duplicate), Home stays put even though the other files were added; the student has to find "Continue with n files".                     | Go to `/preview` whenever at least one file was accepted, and show the problems there (Preview now has an "Added … · skipped …" line for this). | Lead   |
| U2  | Low    | Several duplicates produced one line each.                                                                                                                                      | Grouped: "3 files are already added, so they were skipped: a.jpg, b.jpg, c.jpg." (single duplicate keeps the old wording).                      | Fixed  |
| U3  | Low    | Duplicate detection uses name + size + lastModified. The iOS photo picker gives each pick a fresh lastModified, so the same photo picked twice on iPhone is not caught.          | Known limit; no hashing by design. Could fall back to name + size for images named `IMG_*`, if false positives are acceptable.                  | Lead   |

## Preview

| #   | Sev    | Friction                                                                                                                         | Recommendation                                                                                                                                                                     | Status  |
| --- | ------ | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| P1  | High   | Thumbnails are too small to check a photo is sharp and complete, especially at 375 px (two columns).                             | Tap/click a page → larger view (modal dialog, ← → between pages, Esc/Close/backdrop, focus returns to the page last shown). PDFs show page 1 rendered at 960 px.                  | Fixed   |
| P2  | Medium | Removing several pages meant one × per page; easy to hit the wrong one on a phone.                                               | "Select" mode with a checkbox per page, Select all / Clear selection, "Remove selected (n)" in the sticky bar, then an inline "Remove n pages? Keep / Remove" confirmation.       | Fixed   |
| P3  | Medium | No sign of how many more files fit or the size limits until a file was refused.                                                  | "You can add 7 more files (up to 10 · photos 40 MB, PDFs 10 MB each)" above the grid; the Add tile shows "7 more"; "File limit reached" at the limit.                          | Fixed   |
| P4  | Medium | Adding files gave no visible result when some were skipped as duplicates.                                                        | Visible line "Added 1 file · 1 file already added, skipped · 1 file couldn't be added", plus the reasons in the error list.                                                    | Fixed   |
| P5  | Medium | A PDF set over 50 pages only failed after upload, on the server.                                                                 | Warning before processing: "These files have 61 pages. Up to 50 pages can be read at once — remove 11 pages or split the PDF…".                                                 | Fixed   |
| P6  | Low    | Files and order surviving Preview → Home → Preview was untested.                                                                 | Covered by a test (session state; reorder, go home, "Continue with 3 files").                                                                                                    | Fixed   |
| P7  | Low    | Rotating a sideways photo isn't possible.                                                                                        | Needs the File itself replaced in the session (re-encoded via canvas) and in the IndexedDB originals: a `replaceFile(id, file)` action in `state/*`. A CSS-only turn would lie. | Skipped |
| P8  | Low    | Multi-remove has a confirm, not undo.                                                                                            | Undo would need a session action that puts files back at their old positions with the same ids (`addFiles` appends with new ids).                                                | Lead    |

## Processing

| #   | Sev    | Friction                                                                                                                                                     | Recommendation                                                                                                                                                                                                           | Status |
| --- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| R1  | High   | One spinner line for up to a minute; Cancel vanished once the answer started arriving.                                                                       | Stage list built only from real signals: "Wake the server" (only if `lib/wake` reported it), "Upload and read n files" (`uploading`), "Prepare study materials" (`processing`); elapsed m:ss; Cancel in every stage. | Fixed  |
| R2  | Medium | Cancelling while the answer was being read showed "The server sent back something unexpected" (`res.json()` aborts → `INVALID_RESPONSE` in `lib/api.ts`). | Preview and Add pages now treat a cancel as a cancel and go back to the pages. Cleaner: map an aborted `res.json()` to `ABORTED` in `processNotes`.                                                                    | Fixed in pages; api.ts: Lead |
| R3  | Medium | A second "Process notes"/"Try again" before re-render aborted the first request and could flip the UI back to idle while the second ran.                     | In-flight guard in Preview and Add pages. `SessionProvider.process` itself still aborts the previous request.                                                                                                           | Fixed  |
| R4  | Low    | The error didn't say the pages were safe.                                                                                                                    | "Your pages are still here, in the same order." under the reason; retry kept for retryable errors.                                                                                                                      | Fixed  |
| R5  | Low    | While the server wakes, Layout's "Waking up the free server" note and the panel both say so.                                                                  | Hide the Layout note on routes that show `ProcessingPanel` (or while `status !== 'idle'`).                                                                                                                              | Lead   |

## Add pages

| #   | Sev    | Friction                                                                                                                | Recommendation                                                                                                                                        | Status |
| --- | ------ | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| A1  | High   | A page already in the notes could be picked again and read twice.                                                       | Files already in the session (uploaded or restored originals) are skipped: "cells-1.jpg is already in these notes, so it was skipped."               | Fixed  |
| A2  | Medium | No count of what was added / skipped / refused, and no room-left figure until "Read" was pressed.                        | "Added … · skipped … · couldn't be added" line, and "These notes have 2 of 50 pages, so you can add up to 48 more."                                 | Fixed  |
| A3  | Low    | The 50-page check counts a PDF as one page.                                                                             | Count PDF pages (pdf.js already gives the count for thumbnails) before sending; the server and merge still enforce 50.                               | Lead   |
| A4  | Low    | `/add-pages` shows no step bar or way back other than the link at the bottom.                                           | Add `/add-pages` to Layout's step paths (as part of Review) or a back link at the top.                                                               | Lead   |

## Review and study

| #   | Sev    | Friction                                                                                                     | Recommendation                                                                                                           | Status |
| --- | ------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| V1  | Medium | `/study` is a stub; Review has no route into flashcards/quiz practice.                                       | A "Study" entry next to "Continue to export" (or a step) leading to the hub, with the flashcards/quiz counts.            | Lead   |
| V2  | Low    | "Add pages" is a small text link in the meta row; easy to miss on 375 px.                                    | Keep it, and also offer it in the empty/after-processing notice ("Missing a page? Add pages").                          | Lead   |
| V3  | Low    | The merge report after Add pages is shown once on arrival; it's gone after a reload.                         | Fine as is; consider keeping it until dismissed.                                                                          | Lead   |

## Export

| #   | Sev    | Friction                                                                                                                                         | Recommendation                                                                                                                                                                                                                     | Status |
| --- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| E1  | High   | Said originals "aren't kept after the page is reloaded" — no longer true: photos are kept in IndexedDB.                                          | Worded from `originalsSave`: `saved` + none → "No original photos are kept with these notes"; `unavailable` → "this browser can't keep them after a reload"; `failed` → "couldn't be stored (storage may be full)"; photos present but not stored → "only kept until this page is reloaded — export now". | Fixed  |
| E2  | Medium | After generating, nothing on the format row said it was done; switching formats lost track.                                                       | Per-format status on each row: "Making…", "✓ Saved biology-notes.jpg", "Not made — see the message above", "Cancelled".                                                                                                           | Fixed  |
| E3  | Medium | A failed export had no retry and no way to stop a slow one (server waking).                                                                       | Error notice with "Try again" (not for invalid-notes errors) and "Your notes are unchanged."; Cancel next to Generate while a file is being made.                                                                                  | Fixed  |
| E4  | Medium | `-vN` naming broke on real file names: `biology-notes-v2 (1).jpg` → `biology-notes-v2-1-v2`; `biology-notes.html.jpg` (rename that kept the hidden ending) → `biology-notes-html-v2`. | `openedBaseName` strips "(1)", " copy 2" and export endings before parsing the version → `biology-notes-v3`, `biology-notes-v2`.                                                                                                  | Fixed  |
| E5  | Medium | Rename steps were one long paragraph per system; hard to follow on a phone while switching to the Files app.                                     | One-line intro + numbered steps per system (iOS: Files › Downloads › ⋯ › View Options › Show All Extensions → touch and hold → Rename → "Use .html"); Android says what to do when the ending can't be changed.                   | Fixed  |
| E6  | Low    | "Saved" means the download was handed to the browser; the browser can't confirm the file was written.                                            | Acceptable; the browser's own download UI shows the rest.                                                                                                                                                                          | —      |
| E7  | Low    | On an unknown platform (Linux, some desktops) all four systems' steps are open at once: long.                                                     | Fine for now; could collapse to the two most likely.                                                                                                                                                                               | Skipped |

## Reopen (notes.jpg and other exports)

| #   | Sev | Friction                                                                                         | Recommendation                                                                                               | Status |
| --- | --- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------ |
| O1  | Low | Reopen flow (Home preview card, Replace / Cancel, restored originals, `-vN` names) works well.   | No change. Export formats, the server and the polyglot are untouched; the flagship row stays first/default. | —      |
| O2  | Low | A notes.jpg dropped on Add pages is refused with a clear message pointing to Home.               | Keep.                                                                                                        | —      |

## Accessibility notes (fixed items)

- Larger view: `role="dialog"` + `aria-modal`, labelled by the file name, focus starts on Close,
  Tab is kept inside, Esc closes, focus returns to the page's tile.
- Select mode: real checkboxes named "Select a.jpg"; the confirmation is announced (`role="alert"`)
  and focus goes to "Keep" (the safe choice); after removal focus returns to "Select".
- Processing: only the stage text is a live region (the ticking clock is `aria-hidden`), each
  stage has a hidden "(done)/(in progress)/(next)".
- Thumbnails keep their names ("Preview of …"); the larger image is "Larger view of …", so e2e
  selectors stay unique.
