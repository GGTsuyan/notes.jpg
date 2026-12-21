# notes.jpg launch video (extended)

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
