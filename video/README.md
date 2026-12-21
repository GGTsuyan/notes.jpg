# notes.jpg launch video

Two renders live here:

| File | What | Size |
| --- | --- | --- |
| `out/notes-jpg-launch-hq.mp4` | **HQ remaster** (this branch, `launch-video-hq`): everything rebuilt natively | 1440 × 1080, 4:3, 30 fps, H.264 High, yuv420p, no audio, 49.9 s |
| `out/notes-jpg-launch.mp4` | Previous render (commit f68ea47), kept untouched | 684 × 512, 30 fps, 47.3 s |

## HQ remaster (1440 × 1080)

Same video, same edit: the opening, the file demonstrations, the window and caption treatment,
the cursor behaviour and the ending are the original's. The difference is that **no frame of the
low-resolution reference video is used as footage any more**. Every shot is rebuilt and drawn at
1440 × 1080:

- **Typing hook, captions, file names, rename fields, window chrome, cursor:** native text and
  vector shapes (Inter, bundled).
- **File icons:** the tile, the document pages with their PDF / HTML / DOCX / ZIP badges and the
  photo icon, drawn as React elements.
- **PDF window:** page 1 of the app's real PDF export of these notes, rendered at 300 dpi.
- **HTML window:** the app's real exported study site (`notes.html`), captured at 3.2× pixel density.
- **Word window:** the real Word export's text, laid out natively the way the original's Word window
  shows it. (LibreOffice renders the .docx in different fonts, so it wasn't used.)
- **ZIP window:** the real ZIP export's file list and sizes, drawn natively. It has 8 entries,
  because this export holds one original page; the original video's had two.
- **New section (review editor, flashcards, quiz, dashboard):** screenshots of the deployed app
  (`main`, including the redesigned study page), taken at 90% browser zoom and 2.7× pixel
  density, so the window shows them at their native sharpness.

### What changed in the new section

- **Review editor.** A definition is opened, given a short edit (" Found with v = fλ."), and closed
  with Done, so the updated definition is visible. Then Flashcards, Quiz and Mind map.
  Caption: “everything in one place.”
- **Flashcards.** The question, then Flip, the answer held for about a second, Know it, and the
  next card. Caption: “test what you remember.”
- **Quiz.** One complete question: select B, Check answer, then Correct with its explanation, all
  in view. Caption: “see what you actually know.”
- **Study dashboard (redesigned page).** Two scroll stops that land on whitespace, so no text is
  cut in half under the title bar:
  1. the Reviewer, Flashcards and Quiz progress rows;
  2. the Focus timer, Needs more work and Activity.

  Caption: “and track your progress.”

The progress shown is what the app recorded for the capture script's actions. Before filming,
the script runs one flashcard round and one quiz attempt (2 of 3); the filmed part then adds
what you see. The clock is fixed to 18 Dec 2026. No numbers were typed in.

### How the original was rebuilt

Every frame of the reference was measured. The scripts are in `qa/measure/`, and the results are
data in `src/hq/originalTimeline.ts` and `src/hq/data/original-cursor.json`:

- **Typing:** the hook's exact text on every frame.
- **Icon zoom:** from the tile, pill and photo widths.
- **Windows:** open and close scale curves, from the traffic lights' spacing.
- **Renames:** every edit, keystroke and commit frame, from close-ups of the filename label.
- **Captions:** fade frames, from their box darkness.
- **Cursor:** its tip on every frame, by template matching.

The rebuilt part keeps the original's frame numbers exactly (0–786). The ending is the original's
frames 1038–1184.

**The handwritten photo.** No full-resolution original of the photo exists in the repo or the
owner's Drive. `public/hq/notes-photo.jpg` (770 × 1025) was reconstructed by aligning the reference
frames in which the page is shown largest. In each one the caption, cursor and title bar sit in a
different spot relative to the page, so the merge (`qa/measure/mosaic.py`) takes each pixel from the
sharpest frame where it is unobstructed. The result is about 1.5× the detail of any single frame.
It is still the one asset that comes from the reference: if the original photo turns up, drop it
in as `public/hq/notes-photo.jpg` (portrait, about 3:4) and re-render.

**What still differs from the original video, on purpose:**

- **The PDF and HTML windows show today's exports.** They set type slightly differently from the
  versions in the original video. The PDF page is shown at 1.1×, and the HTML capture is framed
  to match.
- **"1.1 MB" in the ending is kept as the original's text.** The ending was to stay unchanged.

### Render

```bash
cd video
npm install
REMOTION_BROWSER=/path/to/chrome-headless-shell npm run render:hq   # REMOTION_BROWSER only when offline
```

That runs `remotion render NotesJpgLaunchHQ out/notes-jpg-launch-hq.mp4 --codec=h264 --crf=14
--x264-preset=slow --pixel-format=yuv420p --muted`.

The composition lays everything out in the original's 684 × 512 coordinates and scales the whole
stage by 1440 / 684 (`src/hq/HQ.tsx`). Proportions are therefore exactly the original's, with no
stretch, crop or bars; the one spare pixel row top and bottom is background. `HQDesignSize`
renders the same timeline at 684 × 512 for frame-by-frame comparison with the reference.

To re-capture the app images, build `main` and run it on port 4400 without a reading-service key,
then:

```bash
node capture/capture-hq.cjs <dir>
node capture/capture-html.cjs <dir>
```

The capture scripts' comments describe the steps.

### HQ source

- `src/hq/HQ.tsx`: the stage and the three parts (rebuilt original, new section, rebuilt ending).
- `src/hq/originalTimeline.ts`: the original's measured timing, as data.
- `src/hq/newTimeline.ts`: the new section's script (moves, clicks, typing, scrolls, captions).
- `src/hq/geometry.ts`: measured layout (icon, windows) in design coordinates.
- `src/hq/components/`: `IconView` (file icons, labels, rename field) and `WindowContents` (the
  photo, PDF, HTML, Word and ZIP windows).
- `src/hq/scenes/`: `OriginalPart`, `NewSectionHQ` and `EndingHQ`.
- Reused vector components: `src/components/` (`MacWindow`, `Caption`, `Cursor`, `TypingText`).

### QA

- `contact-sheet-hq.png`: the final video at 2 fps.
- `qa/hq-compare/*.png`: for each window and the ending, original | previous render | HQ, plus the
  same region at 1440 px: the previous render enlarged next to the HQ at 1:1.
- The rebuilt part was compared with the reference frame by frame at 684 × 512 (timing, positions,
  sizes), and the window contents, icon sizes, rename field and cursor targets were corrected
  until they lined up.
- A short preview (frames 740–1000, the join into the new section) was checked first. The final
  render was then inspected at 2 fps throughout and at 7–10 fps across both joins.
- The HQ source contains no video element and does not reference the reference footage.

---

# Previous render (684 × 512, commit f68ea47)

`out/notes-jpg-launch.mp4`: **684 × 512, 30 fps, H.264 (High, yuv420p), no audio stream, 47.3 s.**

This is the original launch video (`reference/reference.mov`) with **the conversation segment
removed** and **new feature demonstrations in its place**. Everything else is the original, frame
for frame.

| Time (s)    | What                                                                                                   | Source                          |
| ----------- | ------------------------------------------------------------------------------------------------------ | ------------------------------- |
| 0.0 – 26.2  | Typing hook, notes.jpg, handwritten page, PDF reviewer, HTML study site, Word file, ZIP, back to notes.jpg | Original, frames 0–786          |
| 26.2 – 33.5 | notes.jpg opens in the app: review editor, a definition is edited, Flashcards, Quiz, Mind map. Caption “everything in one place.” | New                             |
| 33.5 – 39.3 | Study: a flashcard is flipped and marked “Know it”, then a quiz question is answered and checked. Caption “not just notes. a way to study.” | New                             |
| 39.3 – 42.4 | Study progress: flashcard and quiz progress, “Needs more work”, activity. Caption “see how far you've come.” Then the window closes. | New                             |
| 42.4 – 47.3 | notes.jpg, “one file. 1.1 MB. every format.”, fade out                                                 | Original, frames 1038–1184      |

Original frames 787–1037 (the chat with a classmate) are no longer in the video.

## Render

```bash
cd video
npm install
npm run render            # -> out/notes-jpg-launch.mp4
npm run studio            # preview / scrub in Remotion Studio
```

Remotion downloads its own headless Chrome. On a machine that can't reach the internet, point it
at an installed Chrome or headless shell:

```bash
REMOTION_BROWSER=/path/to/chrome-headless-shell npm run render
```

This folder has its own `package.json`. It is **not** one of the app's npm workspaces, and the
root ESLint, Prettier and `.dockerignore` all skip `video/`, so the app's build, tests and Docker
image are unaffected.

## Source layout

- `src/timeline.ts`: **all timing lives here.** It holds the cut points into the original, and
  the new section as a script of UI actions (move, click, type, scroll, caption, close). That
  script is compiled into frame-indexed cursor, screen and caption events. Everything is
  frame-based and deterministic, with no randomness.
- `src/theme.ts`: measured colours and geometry (window, caption, fonts).
- `src/components/`: reusable `MacWindow`, `Cursor`, `Caption`, `FileIcon`, `FilenameLabel` and
  `TypingText`.
- `src/scenes/Main.tsx`: the video. It plays the original (`public/original-684x512.mp4`), then the
  new section, then the original ending. A cursor overlay runs across both cuts.
- `src/scenes/NewFeatures.tsx`: the new section.
- `src/scenes/Recreation.tsx`: rebuilds single original frames with the components. It is used only
  for the side-by-side check below.
- `public/app/*.jpg`: real screenshots of the app (see below). `public/fonts/`: Inter (SIL Open
  Font License).
- `capture/`: the script and data that produced the screenshots.

## Why the original segments use the original's own frames

No editable source of the original exists (no Remotion or other project in the repo), so the
original MP4 is the only source. Rebuilding those 31 seconds by hand could only drift from them.
Playing the original's frames keeps them exact. They are only scaled from 1078 × 806 to 684 × 512
and re-encoded as H.264. QA measured a mean difference of under 2/255 per frame against the
original, with no dropped or shifted frames.

The new section is built in Remotion from components measured against the original:

- **Window.** It has the notes.html and notes.pdf windows' width, horizontal position, title bar,
  traffic lights, corner radius and shadow. It is 22 px taller than those windows, with the same
  vertical centre, so whole app screens fit.
- **Opening and closing.** These use the scale curves measured from the window that originally
  sat in this slot (frames 787–793 and 1033–1037).
- **Cursor.** It is the original's arrow. It continues the original's cursor motion at the first
  cut. At the second cut it glides to the spot where the original's cursor rests: for the first
  13 frames of the ending, that resting cursor is painted out.
- **Captions.** They have the same box, size, font and roughly 5-frame fades.

## App content

The screens are the real app, built from this repo's `main` branch and run locally. They are
captured with Playwright at a 760 × 682 viewport (`capture/capture.cjs`). The app has no
reading-service key here, so `/api/process` was answered with `capture/wave-motion-assignment.json`,
as the e2e tests do.

That JSON is the Wave Motion Assignment shown in the original:

- **Taken word for word from the original's frames:** the title, the subject, the three topics
  with their summaries and key points, and quiz question 1 with its choices and explanation.
- **Not visible in the original:** the definitions, the flashcards, quiz questions 2 and 3, and the
  mind map. They were written only from what the handwritten page says (v = fλ, f = v / λ, and the
  units of speed, frequency and wavelength). The counts match the original's own “3 topics · 3
  definitions · 4 flashcards · 3 questions”.
- **The uploaded page:** the handwritten photo, cropped from the original's own frame 8.65 s.

The study progress shown is what the app recorded for the actions in the capture script. Before
the filmed part, the script runs one earlier flashcard session and one quiz attempt (2 of 3), with
the clock fixed to 18 Dec 2026, 3:40 PM. The filmed part, at 4:05 PM, adds the actions you see. No
statistics were typed in.

## Checks

- `qa/compare/sbs-*.png`: each image shows the original frame, the Remotion frame, and their
  difference ×3, side by side.
  - `hook`, `photo`, `pdf` and `window` rebuild original frames with the components.
  - `new-*` set new frames beside the original window scenes they must match.
- `qa/sidebyside.py` makes these images.
- `contact-sheet.png`: the final video at 2 fps.
- The final render was inspected at 2 fps throughout and at 6 fps across the new section and both
  cuts. A separate QA pass checked:
  - stream properties;
  - a per-frame comparison of the kept original segments (offsets −2…+2);
  - cursor tracking on every frame (no jumps at the cuts or screen changes);
  - flashes, caption overlap and styling;
  - that no visible text calls the product “AI”.

## How the reference was measured

The original was decoded and scaled to 684 × 512 at every frame. Window, icon and caption bounding
boxes, colours, the cursor's position and the traffic-light positions were measured per frame with
numpy (for example, the window sits at 212–868 of 1078 px, and the caption box at 404–675 × 705–759).
Original properties: HEVC, 1078 × 806, 30 fps, 39.5 s, no audio.
