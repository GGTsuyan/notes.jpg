# notes.jpg Design System: MASTER

Global source of truth. Page-specific rules live in `pages/<page>.md` and override this file; the
app-specific layouts, component specs and accessibility rules are in the root `DESIGN.md`.
Tokens are implemented once, in `client/src/index.css` (`@theme` and `@layer components`).

> Process: the starting point came from the UI UX Pro Max design-system search (style: *Minimalism
> and Swiss*, light, low motion, spacious). Its generated palette (teal and orange) and its
> Google-Fonts pairing were deliberately **not** used: the brief fixes a neutral monochrome, and
> the CSP (`default-src 'self'`) forbids remote fonts. Everything below was then refined against
> an Impeccable critique of the running app.

## Direction

**Quiet paper.** A calm, monochrome study desk: warm off-white paper, near-black ink, hairline rules,
a confident grotesk, and a monospace reserved for file data. Quality comes from restraint: few colours, one radius family, one shadow,
generous and regular spacing. Colour carries only hierarchy, interaction and real errors.

Not: gradients, glass, accent colours, nested cards, decorative icons, illustrations, metrics.

## Colour (all text tokens meet 4.5:1 on paper, surface and sunken)

| Token | Hex | Use |
|---|---|---|
| `paper` | `#FAFAF8` | page background, sticky bars |
| `surface` | `#FFFFFF` | upload area, thumbnails, cards, toast |
| `sunken` | `#F4F4F2` | hover fill, selected row, notices, open states |
| `ink` | `#171717` | primary text, primary button (17.2:1 on paper) |
| `ink-muted` | `#525252` | secondary text (7.5:1) |
| `ink-subtle` | `#6B6B6B` | metadata, helper text, placeholders (5.1:1 paper, 4.8:1 sunken) |
| `faint` | `#A1A1A1` | decoration and disabled only; never text that must be read |
| `line` | `#E8E8E5` | hairlines, default borders |
| `line-strong` | `#D4D4D0` | control outlines, hover borders |
| `danger` | `#B42318` | real errors only (6.3:1) |
| `warn` | `#8A4B08` | warnings (6.5:1) |

`#737373` from the brief was raised to `#6B6B6B` for secondary metadata because `#737373` is 4.31:1 on
`#F4F4F2`. `#A1A1A1` is 2.5:1, so it is limited to non-text uses.

## Typography

- **Schibsted Grotesk Variable** (everything you read: titles 600 tightly tracked, body 400) and
  **JetBrains Mono Variable** (file data only: file names and endings, counts, sizes, step and
  item numbers), both bundled with `@fontsource` (no CDN). Inter, Geist and the serif were removed.
- Roles (token, size, line-height): `display` clamp(2.5 to 3.75rem) / 1.0, 600, -0.04em, home headline ·
  `title` clamp(1.875 to 2.375rem) / 1.1, 600, -0.033em, page titles and the document title ·
  `heading` 17px / 1.4, 600 · `body` 16px / 1.6 · `ui` 15px / 1.45, 500 for controls ·
  `small` 13px / 1.5 · `micro` 12px / 1.4, labels; `font-mono` for file data. Weights used: 400, 500, 600 only.
- Reading measure: prose capped near 65ch (`max-w-prose`, `max-w-md`); headings `text-balance`.
- Numerals in lists and steps use `tabular-nums`.

## Spacing, shape, depth

- 4px base (Tailwind scale). Regular steps: 2, 3, 4 (component interiors), 6, 8 (group gaps), 10 to 14
  (section gaps). Page padding 20px (mobile) / 32px (>=640px). Page container 64rem; content columns
  are centred at their own measure (home 36rem, preview 56rem, review 48rem, export and add-pages 42rem).
- Radius: `sm` 6 (small marks), `md` 8 (controls), `lg` 12 (containers). Nothing else.
- Borders and surface shifts instead of shadows. One shadow, `shadow-float`, for the undo toast only.
- No nested cards: an open item card holds fields on its own surface, not inside another box.

## Components (classes in `index.css`, constants in `components/ui.ts`)

- Buttons `.btn` 44px (`.btn-sm` 36px): `primary`, `secondary`, `ghost` (tertiary), `danger`,
  `.btn-icon` (36px, 44px on touch). Disabled, hover, active, focus-visible and busy states are shared.
- `.link` inline actions (min 36px, 44px on touch) · `.panel` surface · `.notice` (+ `-warn`,
  `-error`): a full border and soft fill, never a one-sided bar · `.field`/`.select` underline inputs ·
  `.label`/`.meta` text roles · `.action-bar` solid sticky bar with safe-area padding ·
  `.progress` indeterminate bar · `.rise` entrance.
- Not used in this product, so not built: toggle, search, tooltips as components (native `title`),
  modals (everything is inline; confirmations are inline `role="group"` prompts).

## Motion

120 to 180ms, `cubic-bezier(.22,.8,.3,1)`, colour/background/border and one 6px rise for toast and
opened cards. No bounce, no page transitions. `prefers-reduced-motion` collapses all durations and
turns the progress bar static.

## Responsive principles

Mobile first. Breakpoints: 480 (card and thumbnail columns), 640 (`sm`: padding, header height),
768, 1024. Header: brand left, numbered 4-step text progress (01 to 04) right; on phones only the current step keeps its
label. Review sections are a left rail from 768px and a pill row below. Primary actions live in a sticky bottom bar (phones and desktop alike) so they never need
scrolling. Safe-area insets honoured (`viewport-fit=cover`, `env(safe-area-inset-bottom)`).
Bottom tab navigation was intentionally **not** added: it would stack under the sticky action bars
and this is a linear four-step flow, not a multi-destination app.

## Anti-patterns (enforced in review)

Gradients, glassmorphism or backdrop blur, accent colours, hard offset shadows, side-stripe borders,
eyebrow labels, hero metrics, icon-heading card grids, nested cards, emoji as icons, raw hex or
arbitrary `text-[..px]` in components (use tokens), text below 12px, grey text below 4.5:1.
