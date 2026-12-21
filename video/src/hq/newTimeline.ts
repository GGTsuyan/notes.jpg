/**
 * The new section (replaces the original's conversation): notes.jpg opened in the app, as a
 * script of UI actions on real screenshots of the deployed app (capture/capture-hq.cjs, 90%
 * browser zoom = 844 x 758 CSS px, 2.7x pixels). Compiled into frame-indexed events, exactly like
 * the first render's timeline, so all timing for this part lives here.
 */
import boxesJson from '../../capture/boxes-hq.json';
import { WINDOWS } from './geometry';
import type { Point } from './originalTimeline';

type Box = { x: number; y: number; width: number; height: number };
const boxes = boxesJson as unknown as Record<string, Box>;

export const APP_VIEWPORT = { width: 844, height: 758 } as const;
const W = WINDOWS.app;
export const APP_SCALE = W.width / APP_VIEWPORT.width;

/** The previous render's last cursor point, in the original's last kept frame (786 -> 787). */
export const NEW_CURSOR_START: Point = { x: 365.5, y: 327.5 };

export const appToDesign = (x: number, y: number): Point => ({
  x: W.left + x * APP_SCALE,
  y: W.top + 26.6 + y * APP_SCALE,
});
const target = (name: string, fx = 0.5, fy = 0.5) => {
  const b = boxes[name];
  if (!b) throw new Error(`No captured box "${name}"`);
  return appToDesign(b.x + b.width * fx, b.y + b.height * fy);
};

export const CLOSE_BUTTON: Point = { x: W.left + 15.2, y: W.top + 13.3 };

type Action =
  | { kind: 'wait'; frames: number }
  | { kind: 'move'; to: Point; frames: number; easeOutOnly?: boolean }
  | { kind: 'click'; screen: string }
  | { kind: 'show'; screen: string }
  | { kind: 'sequence'; prefix: string; count: number; frames: number; ease?: boolean; hideCursor?: boolean }
  | { kind: 'caption'; text: string }
  | { kind: 'captionOff' }
  | { kind: 'close' };

const MOVE = 10;
const go = (name: string, screen: string, frames = MOVE, fx = 0.5, fy = 0.5): Action[] => [
  { kind: 'move', to: target(name, fx, fy), frames },
  { kind: 'wait', frames: 2 },
  { kind: 'click', screen },
];

export const NEW_SCRIPT: Action[] = [
  // Review editor: choose a definition, make a short edit, see it saved, then the other sections.
  { kind: 'move', to: target('tab-definitions'), frames: 13, easeOutOnly: true },
  { kind: 'wait', frames: 2 },
  { kind: 'click', screen: 'r-defs' },
  { kind: 'caption', text: 'everything in one place.' },
  { kind: 'wait', frames: 4 },
  ...go('def1card', 'r-def-open', 10, 0.35),
  { kind: 'wait', frames: 3 },
  ...go('def1field', 'r-type-00', 9, 0.25, 0.8),
  { kind: 'wait', frames: 3 },
  { kind: 'sequence', prefix: 'r-type', count: (boxes as unknown as { typeCount: number }).typeCount, frames: 24, hideCursor: true },
  { kind: 'show', screen: 'r-typed' },
  { kind: 'wait', frames: 6 },
  ...go('btn-done', 'r-def-done', 10),
  { kind: 'wait', frames: 14 },
  ...go('tab-flashcards', 'r-cards', 10),
  { kind: 'wait', frames: 5 },
  ...go('tab-quiz', 'r-quiz', 8),
  { kind: 'wait', frames: 5 },
  ...go('tab-mindmap', 'r-mind', 8),
  { kind: 'wait', frames: 4 },
  ...go('btn-explore', 'r-mind-map', 9),
  { kind: 'wait', frames: 16 },
  { kind: 'captionOff' },
  // Flashcards: question, flip, answer (held long enough to read), Know it, next card.
  ...go('btn-study', 'h-before', 11),
  { kind: 'wait', frames: 5 },
  ...go('btn-due', 'f-q1', 11),
  { kind: 'caption', text: 'test what you remember.' },
  { kind: 'wait', frames: 13 },
  ...go('btn-flip', 'f-a1', 10, 0.5),
  { kind: 'wait', frames: 28 },
  ...go('btn-know', 'f-q2', 9),
  { kind: 'wait', frames: 8 },
  { kind: 'captionOff' },
  // Quiz: one complete question, with the explanation left on screen.
  ...go('btn-back1', 'h-mid', 12),
  { kind: 'wait', frames: 3 },
  ...go('btn-quiz', 'q-1', 11),
  { kind: 'caption', text: 'see what you actually know.' },
  { kind: 'wait', frames: 9 },
  ...go('opt-b', 'q-1-sel', 10, 0.12),
  { kind: 'wait', frames: 6 },
  ...go('btn-check', 'q-1-fb', 9),
  { kind: 'wait', frames: 4 },
  { kind: 'move', to: appToDesign(800, 480), frames: 10 },
  { kind: 'wait', frames: 20 },
  { kind: 'captionOff' },
  // Study dashboard: progress rows, then needs-more-work and activity (clean scroll stops).
  ...go('btn-back2', 'h-after', 12),
  { kind: 'caption', text: 'and track your progress.' },
  { kind: 'wait', frames: 12 },
  { kind: 'move', to: appToDesign(640, 610), frames: 10 },
  { kind: 'sequence', prefix: 'h-scroll1', count: 12, frames: 18, ease: true },
  { kind: 'wait', frames: 22 },
  { kind: 'sequence', prefix: 'h-scroll2', count: 14, frames: 22, ease: true },
  { kind: 'wait', frames: 28 },
  { kind: 'captionOff' },
  { kind: 'move', to: CLOSE_BUTTON, frames: 12 },
  { kind: 'wait', frames: 3 },
  { kind: 'close' },
];

export type CursorKey = { from: number; to: number; a: Point; b: Point; easeOutOnly: boolean };
export type CaptionKey = { text: string; in: number; out: number };

/** Opening: the window that sat in this slot popped at 1.064x and settled (original 787-793). */
export const NEW_OPEN_SCALES = [1.064, 1.057, 1.039, 1.022, 1.012, 1.004, 1];
/** Closing (original 1033-1037), then gone. */
export const NEW_CLOSE_SCALES = [1, 0.985, 0.945, 0.863, 0.64];
export const NEW_CLOSE_OPACITY = [1, 1, 1, 0.92, 0.45];
export const NEW_CLOSE_BLUR = [0, 0, 0.3, 0.8, 2.2];
export const CAPTION_FADE = 5;

const compile = () => {
  let f = 0;
  let pos = NEW_CURSOR_START;
  const cursor: CursorKey[] = [];
  const hidden: Array<[number, number]> = [];
  const screens: Array<{ frame: number; src: string }> = [{ frame: 0, src: 'r-summary' }];
  const captions: CaptionKey[] = [];
  let closeAt = -1;
  for (const a of NEW_SCRIPT) {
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
        screens.push({ frame: f + 2, src: a.screen });
        f += 2;
        break;
      case 'show':
        screens.push({ frame: f, src: a.screen });
        break;
      case 'sequence':
        for (let k = 0; k <= a.count; k++) {
          const t = k / a.count;
          const e = a.ease ? (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2) : t;
          screens.push({ frame: f + Math.round(e * a.frames), src: `${a.prefix}-${String(k).padStart(2, '0')}` });
        }
        screens.sort((p, q) => p.frame - q.frame);
        if (a.hideCursor) hidden.push([f, f + a.frames + 7]);
        f += a.frames;
        break;
      case 'caption':
        captions.push({ text: a.text, in: f, out: Number.POSITIVE_INFINITY });
        break;
      case 'captionOff':
        captions[captions.length - 1].out = f;
        break;
      case 'close':
        closeAt = f;
        f += NEW_CLOSE_SCALES.length;
        break;
    }
  }
  return { cursor, hidden, screens, captions, closeAt, length: f, endCursor: pos };
};

export const NEW_HQ = compile();
