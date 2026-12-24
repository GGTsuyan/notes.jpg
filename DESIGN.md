---
name: notes.jpg
description: Quiet paper. Turn handwritten notes into study materials in four calm steps.
colors:
  paper: "#FAFAF8"
  surface: "#FFFFFF"
  sunken: "#F4F4F2"
  ink: "#171717"
  ink-muted: "#525252"
  ink-subtle: "#6B6B6B"
  line: "#E8E8E5"
  line-strong: "#D4D4D0"
  danger: "#B42318"
  warn: "#8A4B08"
typography:
  display:
    fontFamily: "Schibsted Grotesk Variable, system-ui, sans-serif"
    fontSize: "3.75rem"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.04em"
  title:
    fontFamily: "Schibsted Grotesk Variable, system-ui, sans-serif"
    fontSize: "2.375rem"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.033em"
  body:
    fontFamily: "Schibsted Grotesk Variable, system-ui, sans-serif"
    fontSize: "1rem"
    lineHeight: 1.6
  ui:
    fontFamily: "Schibsted Grotesk Variable, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 500
  mono:
    fontFamily: "JetBrains Mono Variable, ui-monospace, monospace"
    fontSize: "0.75rem"
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
spacing:
  sm: "8px"
  md: "16px"
  lg: "32px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.md}"
    height: "44px"
    padding: "0 20px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "44px"
---

# DESIGN.md: notes.jpg

Visual and interaction guidelines for the app. The global system (tokens, rationale, process) is in
`design-system/notes-jpg/MASTER.md`; tokens are implemented in `client/src/index.css`.

## Identity

A calm monochrome study desk. Warm paper, near-black ink, hairline rules, a confident grotesk for
everything you read and a monospace for real file data. The folded-page mark and the `notes` + mono `.jpg` wordmark
are the only brand elements. Handwriting is not a visual theme: the product accepts JPG, PNG and PDF.

## Navigation

- **Header** (56px phone / 64px >=640px), inside the 64rem page container: wordmark left (links home),
  progress right. The home page shows the wordmark only.
- **Progress** (`Steps`): `01 Upload`, `02 Preview`, `03 Review`, `04 Export` as mono numbers + text. Current = soft
  `sunken` fill; done = muted; todo = subtle. Done steps that can still be opened (Preview needs files,
  Review/Export need study data) are links. Phones keep only the current label (others are screen-reader
  text), so the row never wraps or overflows at 375px.
- **Footer**: "About" link on every page.
- **Primary action bar** (Preview "Process notes", Review "Continue to export", Export "Generate" + file
  name): fixed to the bottom, solid `paper`, hairline above, safe-area padding. No bottom tab bar (see
  MASTER.md). Secondary navigation is inline ("Add pages", "Back to review").

## Pages

| Route | Layout |
|---|---|
| `/` Home | Centred 36rem column. Display headline, one muted line, white upload area (dashed, 12px radius), "Open a notes.jpg file" link, privacy line. |
| `/preview` | 56rem. Title, thumbnails in a 2/3/4/5 column grid (page tile + move/remove icons), dashed Add files tile, sticky bar with count and Process notes. Progress panel replaces the bar while reading; errors in a bordered panel with Try again. |
| `/review` | 64rem (rail 11rem + content). Document title as a quiet input, subject and mono meta line, notice(s), a sticky left section rail (pill row on phones), two/three-column card grid; an opened card spans the row and holds the editor. Sticky bar: save note or empty-field warning with Show, Continue to export. Undo toast above the bar. |
| `/export` | 42rem. Recommended `notes.jpg` row in an ink-bordered panel, other formats as a divided radio list with a mono extension column, issues notice with links back to the fields, rename help in a notice (per-device steps), sticky bar with file name and Generate. |
| `/add-pages` | 42rem. Same upload area; selected files in a divided panel; progress panel while reading. |
| `/about`, `/about/privacy`, `/about/maker`, `*` | Reading column (42rem); 404 centred. |

## Component specs

Buttons 44px (sm 36px), 8px radius, 15px/500; primary ink, secondary white with a strong hairline, ghost for
tertiary actions. Icon buttons 36px (44px on coarse pointers). Inputs are underline fields (hover darkens,
focus ink, invalid danger) because editors sit inside cards. Cards: white, 12px, hairline, hover border
strengthens. Notices: full hairline + soft fill (neutral, warn, error). Toast: ink bar with an Undo chip, `shadow-float`, 8s.
Upload area states: default, hover (border darkens, icon deepens), drag-over (ink border, sunken fill, ink icon,
"Drop to add your notes"), error (inline notice under the area), selected (Preview thumbnails with name/type/size),
uploading (indeterminate bar, Cancel), error with retry.

## Exports

All four files share one look with the app (D106). Colours: `server/src/exports/theme.ts` (PDF, Word, picture) and the
variables in `html-template/styles.css`; keep both equal to `index.css`. Every file starts with the `notes.jpg`
wordmark, the title, the subject and one line of counts; section headings are sentence case over a `line-strong` rule,
rows are divided by `line` hairlines, reading notes sit in a soft full box.

- **HTML guide**: 768px column, embedded Schibsted Grotesk, light and dark. 44px buttons; four tabs fit at 320px
  (their counts show from 641px). Right answers in ink, wrong ones in the error red, always with a label.
- **PDF**: A4, Schibsted with Inter and Noto Sans Math as fallbacks. Numbers hang in their own column; definitions and
  flashcards are two-column rows that never split; the Question/Answer header repeats on each page.
- **Word**: Calibri, built only from named styles (Title, Subtitle, Heading 1 to 3, "Notes ..."), tables with
  horizontal hairlines and a repeated header row.
- **Picture (.jpg)**: 1200x1500 study sheet: title (up to 3 lines), topics, key terms, counts, how to rename.

## Responsive behaviour

Mobile-first; verified at 375, 390, 430, 768, 1024, 1280, 1366 and 1440 with no horizontal overflow.
Content never stretches: every page column has a measure. Cards are two columns on phones, three from 640px.

## Accessibility

Text contrast >= 4.5:1 (tokens documented in MASTER.md); visible 2px ink focus ring (offset 2px) on every
control; touch targets >= 44px on coarse pointers; icon-only buttons have names; errors use `role="alert"`
and are linked to fields with `aria-describedby`; tabs follow the WAI-ARIA tabs pattern; progress uses
`aria-current="step"`; `prefers-reduced-motion` removes motion; nothing relies on colour alone (flagged
items also have a text label for screen readers).
