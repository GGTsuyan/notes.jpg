/**
 * The original video's first 26.2 s (frames 0-786) and its ending (original frames 1038-1184),
 * as data. Every frame number below was measured on reference/reference.mov (30 fps): typing
 * steps from the text's width, window scales from the traffic lights' spacing, icon zoom from
 * the tile / pill / photo widths, captions from their box darkness, renames from close-ups of
 * the filename label. The HQ scenes render these states natively; no original frame is used.
 */
import cursorJson from './data/original-cursor.json';

export type FileKind = 'jpg' | 'pdf' | 'html' | 'docx' | 'zip';
export type Point = { x: number; y: number };

// ---------------------------------------------------------------------------------------------
// Typing hook (frames 0-128). [frame, characters shown] anchors; frames in between fill in one
// character at a time, which is how the original types (and deletes).

export const HOOK_LINES = ['what if you had one file', 'that can be your whole reviewer'] as const;
const HOOK_ANCHORS: Array<[number, number, 0 | 1]> = [
  [3, 1, 0], [5, 2, 0], [6, 3, 0], [7, 4, 0], [8, 5, 0], [10, 6, 0], [11, 7, 0], [12, 8, 0],
  [13, 9, 0], [15, 10, 0], [16, 11, 0], [18, 13, 0], [20, 14, 0], [21, 15, 0], [22, 16, 0],
  [23, 17, 0], [25, 18, 0], [26, 19, 0], [28, 21, 0], [30, 22, 0], [31, 23, 0], [32, 24, 0],
  [44, 24, 0], [45, 23, 0], [46, 21, 0], [47, 19, 0], [48, 17, 0], [49, 16, 0], [50, 13, 0],
  [51, 11, 0], [52, 9, 0], [53, 8, 0], [54, 5, 0], [55, 4, 0], [56, 1, 0], [57, 0, 0],
  [60, 1, 1], [62, 2, 1], [63, 3, 1], [64, 4, 1], [67, 6, 1], [68, 7, 1], [69, 8, 1], [72, 10, 1],
  [75, 13, 1], [77, 14, 1], [78, 15, 1], [81, 16, 1], [82, 18, 1], [84, 19, 1], [85, 20, 1],
  [87, 21, 1], [88, 22, 1], [89, 23, 1], [90, 24, 1], [92, 25, 1], [93, 26, 1], [94, 27, 1],
  [96, 29, 1], [98, 30, 1], [99, 31, 1], [111, 31, 1], [112, 30, 1], [113, 29, 1], [114, 26, 1],
  [115, 24, 1], [116, 22, 1], [117, 20, 1], [118, 18, 1], [119, 16, 1], [120, 15, 1],
  [121, 13, 1], [122, 10, 1], [123, 8, 1], [124, 7, 1], [125, 3, 1], [127, 1, 1], [128, 0, 1],
];

/** What the hook shows at a frame, or null when nothing (not even the caret) is on screen. */
export const hookAt = (f: number): { line: 0 | 1; text: string } | null => {
  if (f < 3 || f > 127 || (f >= 57 && f < 60)) return null;
  let prev = HOOK_ANCHORS[0];
  for (const a of HOOK_ANCHORS) {
    if (a[0] > f) {
      // Between prev and a: one character per step, spread evenly.
      const n = a[2] === prev[2] ? Math.round(prev[1] + ((a[1] - prev[1]) * (f - prev[0])) / (a[0] - prev[0])) : prev[1];
      return { line: prev[2], text: HOOK_LINES[prev[2]].slice(0, n) };
    }
    prev = a;
  }
  return { line: prev[2], text: HOOK_LINES[prev[2]].slice(0, prev[1]) };
};

// ---------------------------------------------------------------------------------------------
// Windows.

export type WindowKind = 'photo' | 'pdf' | 'html' | 'docx' | 'zip';
export type CaptionTiming = { text: string; in: number; inEnd: number; out: number; outEnd: number };

export const ORIGINAL_WINDOWS: Array<{
  kind: WindowKind;
  /** First frame the window is on screen. */
  open: number;
  /** First frame it shrinks; `gone` = first frame without it. */
  closeStart: number;
  gone: number;
  caption: CaptionTiming;
}> = [
  { kind: 'photo', open: 200, closeStart: 261, gone: 264, caption: { text: 'handwritten, hard to read.', in: 209, inEnd: 215, out: 253, outEnd: 258 } },
  { kind: 'pdf', open: 331, closeStart: 373, gone: 376, caption: { text: "now it's a reviewer.", in: 340, inEnd: 343, out: 365, outEnd: 368 } },
  { kind: 'html', open: 441, closeStart: 523, gone: 526, caption: { text: 'now a study site.', in: 449, inEnd: 452, out: 516, outEnd: 519 } },
  { kind: 'docx', open: 591, closeStart: 625, gone: 628, caption: { text: 'and a Word file.', in: 599, inEnd: 602, out: 618, outEnd: 621 } },
  { kind: 'zip', open: 688, closeStart: 722, gone: 725, caption: { text: 'and a zip of everything.', in: 696, inEnd: 699, out: 716, outEnd: 719 } },
];

/** notes.html: the Quiz tab is clicked at 467 and answer B at 489 (cursor arrives a frame before). */
export const HTML_STATES: Array<{ from: number; src: string }> = [
  { from: 0, src: 'summary' },
  { from: 468, src: 'quiz' },
  { from: 490, src: 'quiz-answered' },
];

/** Window opening, from its first frame (measured on the PDF, HTML, Word and ZIP windows). */
export const OPEN_SCALES = [1.32, 1.43, 1.45, 1.38, 1.27, 1.2, 1.13, 1.09, 1.06, 1.03, 1.025, 1.015, 1.007, 1];
export const OPEN_OPACITY = [0.55, 0.92, 1];
export const OPEN_BLUR = [2.5, 0.8, 0];
/** The photo window zooms out of the icon instead (frames 200-213). */
export const PHOTO_OPEN_SCALES = [1.2, 1.45, 1.58, 1.6, 1.55, 1.41, 1.3, 1.21, 1.13, 1.08, 1.055, 1.03, 1.01, 1];
export const PHOTO_OPEN_OPACITY = [0.6, 0.85, 1];
export const PHOTO_OPEN_BLUR = [6, 3.5, 1.5, 0.6, 0];
/** Window closing, from `closeStart`; gone 3 frames later. */
export const CLOSE_SCALES = [0.95, 0.912, 0.875];
export const CLOSE_OPACITY = [1, 0.85, 0.6];
export const CLOSE_BLUR = [0, 0.5, 1.2];

// ---------------------------------------------------------------------------------------------
// Icon scenes.

export type LabelMode = 'plain' | 'pill' | 'edit';
export type IconState = {
  kind: FileKind;
  label: string;
  mode: LabelMode;
  /** Edit field: highlighted extension (before typing) or caret after `label`. */
  selectExt?: boolean;
  backing: boolean;
  zoom: number;
  opacity: number;
  blur: number;
  /** Final shot only: "1.1 MB" under the name. */
  sizeOpacity?: number;
};

const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** After a window closes: small (zoom 0.63) selected icon, then it zooms back in. */
export const SMALL_ZOOM = 0.63;
/** The renames happen at 1.031x the intro's layout (tile 200 px instead of 194). */
export const RENAME_ZOOM = 1.031;

const RENAMES: Array<{
  gone: number;
  zoomStart: number;
  zoomEnd: number;
  from: FileKind;
  to: FileKind;
  edit: number;
  typed: Array<[number, number]>;
  commit: number;
  end: number;
}> = [
  { gone: 264, zoomStart: 272, zoomEnd: 284, from: 'jpg', to: 'pdf', edit: 293, typed: [[304, 1], [308, 2], [314, 3]], commit: 318, end: 330 },
  { gone: 376, zoomStart: 383, zoomEnd: 393, from: 'pdf', to: 'html', edit: 398, typed: [[408, 1], [414, 2], [418, 3], [424, 4]], commit: 428, end: 440 },
  { gone: 526, zoomStart: 530, zoomEnd: 541, from: 'html', to: 'docx', edit: 548, typed: [[558, 1], [564, 2], [568, 3], [574, 4]], commit: 578, end: 590 },
  { gone: 628, zoomStart: 632, zoomEnd: 642, from: 'docx', to: 'zip', edit: 651, typed: [[661, 1], [665, 2], [671, 3]], commit: 675, end: 687 },
  { gone: 725, zoomStart: 730, zoomEnd: 742, from: 'zip', to: 'jpg', edit: 748, typed: [[758, 1], [762, 2], [768, 3]], commit: 772, end: 786 },
];

/** Frames 781-786: the selected notes.jpg shrinks just before the next window (measured). */
const FINAL_SHRINK = [1, 0.985, 0.945, 0.87, 0.786, 0.726].map((z) => z * RENAME_ZOOM);

export const iconAt = (f: number): IconState | null => {
  // notes.jpg first appears (blurred fade-in), is approached (camera zoom) and selected.
  if (f >= 137 && f < 200) {
    return {
      kind: 'jpg',
      label: 'notes.jpg',
      mode: f >= 188 ? 'pill' : 'plain',
      backing: f >= 188,
      zoom: lerp(1, 1.134, ease((f - 174) / 12)),
      opacity: [0.35, 0.6, 0.82, 0.95][f - 137] ?? 1,
      blur: [5, 3, 1.5, 0.5][f - 137] ?? 0,
    };
  }
  for (const r of RENAMES) {
    if (f < r.gone || f > r.end) continue;
    const kind = f >= r.commit ? r.to : r.from;
    let label = `notes.${kind}`;
    let mode: LabelMode = 'pill';
    let selectExt = false;
    if (f >= r.edit && f < r.commit) {
      mode = 'edit';
      let n = 0;
      for (const [tf, tn] of r.typed) if (f >= tf) n = tn;
      if (n === 0) {
        label = `notes.${r.from}`;
        selectExt = true;
      } else label = `notes.${r.to.slice(0, n)}`;
    }
    let zoom = lerp(SMALL_ZOOM, RENAME_ZOOM, ease((f - r.zoomStart) / (r.zoomEnd - r.zoomStart)));
    if (r.to === 'jpg' && f >= 781) zoom = FINAL_SHRINK[f - 781] ?? FINAL_SHRINK[FINAL_SHRINK.length - 1];
    return { kind, label, mode, selectExt, backing: true, zoom, opacity: 1, blur: 0 };
  }
  return null;
};

/** The intro caption under the first notes.jpg. */
export const INTRO_CAPTION: CaptionTiming = { text: 'a photo of my notes.', in: 151, inEnd: 153, out: 172, outEnd: 175 };

// ---------------------------------------------------------------------------------------------
// Ending (original frames 1038-1184; `e` = frames since its start).

export const ENDING_LENGTH = 147;
export const ENDING_CAPTION: CaptionTiming = { text: 'one file. 1.1 MB. every format.', in: 42, inEnd: 46, out: 122, outEnd: 128 };
/** Photo width / 132 at e = 24, 28, 30, 32, 34, 36, 42 (original 1062 ... 1080). */
const END_ZOOM: Array<[number, number]> = [
  [24, 0.636], [28, 0.667], [30, 0.818], [32, 1.0], [34, 1.076], [36, 1.136], [42, 1.159],
];

export const endingIconAt = (e: number): IconState => {
  if (e < 24) {
    return { kind: 'jpg', label: 'notes.jpg', mode: 'pill', backing: true, zoom: SMALL_ZOOM, opacity: 1, blur: 0 };
  }
  let zoom = END_ZOOM[END_ZOOM.length - 1][1];
  for (let i = 0; i < END_ZOOM.length - 1; i++) {
    const [a, za] = END_ZOOM[i];
    const [b, zb] = END_ZOOM[i + 1];
    if (e >= a && e < b) zoom = lerp(za, zb, (e - a) / (b - a));
  }
  // Fade out over the last 18 frames while easing back (original 1166-1184).
  const fade = ease((e - 128) / 18);
  return {
    kind: 'jpg',
    label: 'notes.jpg',
    mode: 'plain',
    backing: false,
    zoom: zoom * lerp(1, 0.82, fade),
    opacity: 1 - fade,
    blur: 0,
    sizeOpacity: ease((e - 38) / 4),
  };
};

// ---------------------------------------------------------------------------------------------
// Cursor (tip, design px), cleaned from template matching on every original frame.

const track = cursorJson as unknown as { a: Record<string, [number, number]>; b: Record<string, [number, number]> };

/** Original frames 0-786. Null before the cursor comes in (frame 168). */
export const originalCursorAt = (f: number): Point | null => {
  if (f < 166) return null;
  if (f < 168) {
    const [x, y] = track.a['168'];
    return { x: x + (168 - f) * 5, y: y + (168 - f) * 8 };
  }
  const p = track.a[String(Math.min(f, 786))];
  if (!p) return null;
  const d = htmlCorrection(f);
  return { x: p[0] + d.x, y: p[1] + d.y };
};

/**
 * Today's exported study site puts the Quiz tab and answer B a little away from where the
 * original's were; the cursor keeps the original's path but lands on the real targets.
 * (Targets: capture/capture-html.cjs boxes, in the 700 px-wide window content.)
 */
const HTML_TAB_FIX = { x: -38.7, y: 26.9 };
const HTML_B_FIX = { x: -15.3, y: 33.7 - 38 * (416.3 / 700) };
const htmlCorrection = (f: number): Point => {
  const keys: Array<[number, Point]> = [
    [455, { x: 0, y: 0 }],
    [466, HTML_TAB_FIX],
    [473, HTML_TAB_FIX],
    [488, HTML_B_FIX],
    [505, HTML_B_FIX],
    [515, { x: 0, y: 0 }],
  ];
  if (f <= keys[0][0] || f >= keys[keys.length - 1][0]) return { x: 0, y: 0 };
  for (let i = 0; i < keys.length - 1; i++) {
    const [a, pa] = keys[i];
    const [b, pb] = keys[i + 1];
    if (f >= a && f <= b) {
      const t = ease((f - a) / (b - a));
      return { x: lerp(pa.x, pb.x, t), y: lerp(pa.y, pb.y, t) };
    }
  }
  return { x: 0, y: 0 };
};

/** Ending (original 1038-1072); leaves the frame top-right after that. */
export const endingCursorAt = (e: number): Point | null => {
  const f = 1038 + e;
  if (f > 1073) return null;
  const p = track.b[String(f)];
  return p ? { x: p[0], y: p[1] } : null;
};
