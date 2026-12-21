/**
 * HQ remaster: every measurement here comes from the original video (reference/reference.mov),
 * in its own 684 x 512 "design" coordinates. The HQ composition draws everything natively in
 * those coordinates and scales the whole stage to 1440 x 1080 (see HQ.tsx), so proportions stay
 * the original's and all text, icons and windows are rendered at full resolution.
 */
export const DESIGN = { width: 684, height: 512 } as const;
export const OUTPUT = { width: 1440, height: 1080, fps: 30 } as const;
/** Uniform scale (width-fit); the 1 px left over vertically is background. */
export const STAGE_SCALE = OUTPUT.width / DESIGN.width;
export const STAGE_OFFSET_Y = (OUTPUT.height - DESIGN.height * STAGE_SCALE) / 2;

/** Centre the icon scenes zoom around (fits the measured selected / small / final states). */
export const ICON_CENTER = { x: 342.6, y: 250 } as const;

/** Icon layout at zoom 1 (the selected notes.pdf icon of original frame 390). */
export const ICON = {
  backing: { left: 245.5, top: 135.8, size: 194, radius: 23 },
  /** The handwritten photo as an icon: frame 165 (unselected) and inside the tile. */
  photo: { left: 276.6, top: 146.6, width: 132, height: 172, border: 5 },
  /** Document page for pdf / html / docx / zip. */
  page: { left: 280.4, top: 153, width: 124, height: 160.5 },
  pill: { top: 335, height: 37, fontSize: 23.6, padX: 12.5, radius: 8.4 },
  plainLabel: { top: 340, fontSize: 25 },
  /** "1.1 MB" under the label in the final shot. */
  size: { top: 368.5, fontSize: 11 },
} as const;

/** Cursor size: 1.0 in window scenes; the icon scenes were captured with a 1.45x cursor. */
export const ICON_CURSOR_SCALE = 1.45;

export type WindowRect = {
  left: number;
  top: number;
  width: number;
  contentHeight: number;
  title: string;
  addressBar?: boolean;
};

/** Window rectangles at rest (scale 1), measured from the traffic lights and title bars. */
export const WINDOWS = {
  photo: { left: 187.2, top: 28.6, width: 311, contentHeight: 423, title: 'notes.jpg' },
  pdf: { left: 134.5, top: 49.7, width: 416.3, contentHeight: 470, title: 'notes.pdf' },
  html: { left: 134.5, top: 50.8, width: 416.3, contentHeight: 351.4, title: 'notes.html', addressBar: true },
  docx: { left: 132.6, top: 48.9, width: 420, contentHeight: 470, title: 'notes.docx' },
  /** 8 rows: the real export holds one original page (the original video's had two). */
  zip: { left: 135.2, top: 93.7, width: 414.6, contentHeight: 246, title: 'notes.zip' },
  /** The new section: notes.jpg opened in the app (as in the previous render). */
  app: { left: 134.5, top: 40, width: 416.3, contentHeight: 373.4, title: 'notes.jpg' },
} satisfies Record<string, WindowRect>;

export const windowCenter = (w: WindowRect) => ({
  x: w.left + w.width / 2,
  y: w.top + (26.6 + w.contentHeight) / 2,
});
