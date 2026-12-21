/**
 * THE timeline. Every frame number in the video comes from this file.
 *
 * Structure (30 fps):
 *   1. ORIGINAL_A  - the original video, frames 0-786 (0:00-0:26.2): typing hook, notes.jpg,
 *                    handwritten page, reviewer (PDF), study site (HTML), Word file, ZIP, and the
 *                    rename back to notes.jpg. Untouched.
 *   2. NEW         - replaces the original's conversation segment (original frames 787-1037):
 *                    notes.jpg opens in the app -> review editor -> study -> progress.
 *   3. ORIGINAL_B  - the original ending, frames 1038-1184: notes.jpg, "one file. 1.1 MB. every
 *                    format." and the fade out. Untouched (except the cursor hand-off, see below).
 */
import boxesJson from '../capture/boxes.json';
import { APP_SCALE, WINDOW } from './theme';

export const FPS = 30;

/** Original frames kept at the start: [0, ORIGINAL_A_END). */
export const ORIGINAL_A_END = 787;
/** First original frame of the kept ending (the conversation window has just closed). */
export const ORIGINAL_B_START = 1038;
/** Total frames in the original file. */
export const ORIGINAL_TOTAL = 1185;
export const ORIGINAL_B_LENGTH = ORIGINAL_TOTAL - ORIGINAL_B_START;

/**
 * In the original, after the window closes the cursor rests on the spot where it clicked
 * (tip at 170.5, 87.5) until frame 1050, then moves away. Our window's close button is
 * elsewhere, so for those first frames the resting cursor is painted out and ours glides there.
 */
export const HANDOFF = {
  frames: 13, // original frames 1038-1050
  cursorTip: { x: 170.5, y: 87.5 },
  patch: { x: 164, y: 82, width: 22, height: 27 },
} as const;

/** Where the original's cursor tip is on the first frame after ORIGINAL_A (and its direction). */
export const CURSOR_START = { x: 365.5, y: 327.5 };

// ---------------------------------------------------------------------------------------------
// The new section, as a script of UI actions on real screenshots of the app.

type Box = { x: number; y: number; width: number; height: number };
const boxes = boxesJson as unknown as Record<string, Box>;

/** A point inside the app (CSS px of the captured viewport) -> video px. */
export const appToVideo = (x: number, y: number) => ({
  x: WINDOW.left + x * APP_SCALE,
  y: WINDOW.top + WINDOW.titleBar + y * APP_SCALE,
});

/** Where the cursor clicks a captured element: its centre, or a point given as fractions. */
const target = (name: string, fx = 0.5, fy = 0.5) => {
  const b = boxes[name];
  if (!b) throw new Error(`No captured box "${name}"`);
  return appToVideo(b.x + b.width * fx, b.y + b.height * fy);
};

export type Point = { x: number; y: number };

type Action =
  | { kind: 'wait'; frames: number }
  | { kind: 'move'; to: Point; frames: number; easeOutOnly?: boolean }
  /** Click: the app's new screen appears `respond` frames later. */
  | { kind: 'click'; screen: string; respond?: number }
  /** Frame-by-frame captured sequence (typing, scrolling): prefix-00 ... prefix-NN. */
  | {
      kind: 'sequence';
      prefix: string;
      count: number;
      frames: number;
      ease?: boolean;
      /** macOS hides the pointer while you type; it comes back when the mouse moves. */
      hideCursor?: boolean;
    }
  | { kind: 'caption'; text: string }
  | { kind: 'captionOff' }
  | { kind: 'close' };

const CLOSE_BUTTON: Point = {
  x: WINDOW.left + WINDOW.trafficFirstX,
  y: WINDOW.top + WINDOW.titleBar / 2,
};

/** Move ~0.4 s, then click: the original's cursor rhythm (e.g. notes.html: Quiz tab, answer B). */
const MOVE = 10;
const go = (name: string, screen: string, frames = MOVE, fx = 0.5, fy = 0.5): Action[] => [
  { kind: 'move', to: target(name, fx, fy), frames },
  { kind: 'wait', frames: 2 },
  { kind: 'click', screen },
];

export const SCRIPT: Action[] = [
  // Opens exactly like the original's window in this slot (pop at 1.064x, settles in 6 frames).
  // The cursor is mid-move in the original's last frame; it carries on to the Definitions tab.
  { kind: 'move', to: target('tab-definitions'), frames: 13, easeOutOnly: true },
  { kind: 'wait', frames: 2 },
  { kind: 'click', screen: 'r-defs' },
  { kind: 'caption', text: 'everything in one place.' },
  { kind: 'wait', frames: 3 },
  // One meaningful edit: open the first definition and add to it.
  ...go('def1card', 'r-def-open', 10, 0.35),
  { kind: 'wait', frames: 3 },
  ...go('def1field', 'r-type-00', 9, 0.2, 0.78),
  { kind: 'wait', frames: 3 },
  { kind: 'sequence', prefix: 'r-type', count: boxes.typeCount as unknown as number, frames: 28, hideCursor: true },
  { kind: 'wait', frames: 5 },
  // Quick tour of the other sections.
  ...go('tab-flashcards', 'r-cards', 10),
  { kind: 'wait', frames: 4 },
  ...go('tab-quiz', 'r-quiz', 8),
  { kind: 'wait', frames: 4 },
  ...go('tab-mindmap', 'r-mind', 8),
  { kind: 'wait', frames: 4 },
  ...go('btn-explore', 'r-mind-map', 9),
  { kind: 'wait', frames: 3 },
  { kind: 'move', to: appToVideo(330, 470), frames: 10 },
  { kind: 'sequence', prefix: 'r-mind-scroll', count: 12, frames: 14, ease: true },
  { kind: 'wait', frames: 15 },
  { kind: 'captionOff' },
  { kind: 'sequence', prefix: 'r-mind-unscroll', count: 12, frames: 12, ease: true },
  // Study.
  ...go('btn-study', 'h-before', 11),
  { kind: 'caption', text: 'not just notes. a way to study.' },
  { kind: 'wait', frames: 5 },
  ...go('btn-due', 'f-q1', 10),
  { kind: 'wait', frames: 5 },
  ...go('btn-flip', 'f-a1', 10, 0.5),
  { kind: 'wait', frames: 9 },
  ...go('btn-know', 'f-q2', 9),
  { kind: 'wait', frames: 7 },
  ...go('btn-back1', 'h-mid', 12),
  { kind: 'wait', frames: 4 },
  ...go('btn-quiz', 'q-1', 10),
  { kind: 'wait', frames: 5 },
  ...go('opt-b', 'q-1-sel', 10, 0.12),
  { kind: 'wait', frames: 4 },
  ...go('btn-check', 'q-1-fb', 9),
  { kind: 'wait', frames: 3 },
  { kind: 'sequence', prefix: 'q-fb-scroll', count: 8, frames: 9, ease: true },
  { kind: 'wait', frames: 15 },
  { kind: 'captionOff' },
  // Progress.
  ...go('btn-back2', 'h-after', 12),
  { kind: 'caption', text: "see how far you've come." },
  { kind: 'wait', frames: 15 },
  { kind: 'move', to: appToVideo(700, 205), frames: 10 },
  { kind: 'sequence', prefix: 'h-scroll', count: 12, frames: 18, ease: true },
  { kind: 'wait', frames: 24 },
  { kind: 'captionOff' },
  { kind: 'move', to: CLOSE_BUTTON, frames: 12 },
  { kind: 'wait', frames: 3 },
  { kind: 'close' },
];

// ---------------------------------------------------------------------------------------------
// Compile the script into frame-indexed events.

export type CursorKey = { from: number; to: number; a: Point; b: Point; easeOutOnly: boolean };
export type ScreenKey = { frame: number; src: string };
export type CaptionKey = { text: string; in: number; out: number };

/** Window opening: frames after the cut, measured from the original (frames 787-793). */
export const OPEN_SCALES = [1.064, 1.057, 1.039, 1.022, 1.012, 1.004, 1];
/** Window closing, measured from the original (frames 1033-1037); then it is gone. */
export const CLOSE_SCALES = [1, 0.985, 0.945, 0.863, 0.64];
export const CLOSE_OPACITY = [1, 1, 1, 0.92, 0.45];
export const CLOSE_BLUR = [0, 0, 0.3, 0.8, 2.2];
/** Caption fade, frames (the original's captions fade in and out over ~5 frames). */
export const CAPTION_FADE = 5;

const compile = () => {
  let f = 0;
  let pos: Point = CURSOR_START;
  const cursor: CursorKey[] = [];
  const screens: ScreenKey[] = [{ frame: 0, src: 'r-summary' }];
  const captions: CaptionKey[] = [];
  const cursorHidden: Array<[number, number]> = [];
  let closeAt = -1;
  for (const a of SCRIPT) {
    switch (a.kind) {
      case 'wait':
        f += a.frames;
        break;
      case 'move':
        cursor.push({ from: f, to: f + a.frames, a: pos, b: a.to, easeOutOnly: !!a.easeOutOnly });
        pos = a.to;
        f += a.frames;
        break;
      case 'click':
        screens.push({ frame: f + (a.respond ?? 2), src: a.screen });
        f += a.respond ?? 2;
        break;
      case 'sequence': {
        for (let k = 0; k <= a.count; k++) {
          const t = k / a.count;
          const eased = a.ease ? (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2) : t;
          screens.push({
            frame: f + Math.round(eased * a.frames),
            src: `${a.prefix}-${String(k).padStart(2, '0')}`,
          });
        }
        if (a.hideCursor) cursorHidden.push([f, f + a.frames + 5]);
        if (a.ease) {
          // Eased: each step lands at its eased time; keep frames ordered.
          screens.sort((p, q) => p.frame - q.frame);
        }
        f += a.frames;
        break;
      }
      case 'caption':
        captions.push({ text: a.text, in: f, out: Number.POSITIVE_INFINITY });
        break;
      case 'captionOff':
        captions[captions.length - 1].out = f;
        break;
      case 'close':
        closeAt = f;
        f += CLOSE_SCALES.length;
        break;
    }
  }
  // After the window has closed the cursor glides to where the original's cursor rests.
  cursor.push({
    from: closeAt,
    to: f + HANDOFF.frames - 1,
    a: pos,
    b: HANDOFF.cursorTip,
    easeOutOnly: false,
  });
  return { cursor, cursorHidden, screens, captions, closeAt, length: f };
};

export const NEW = compile();
export const NEW_LENGTH = NEW.length;

export const TIMELINE = {
  originalA: { from: 0, duration: ORIGINAL_A_END },
  newSection: { from: ORIGINAL_A_END, duration: NEW_LENGTH },
  originalB: { from: ORIGINAL_A_END + NEW_LENGTH, duration: ORIGINAL_B_LENGTH },
} as const;

export const TOTAL_FRAMES = ORIGINAL_A_END + NEW_LENGTH + ORIGINAL_B_LENGTH;
