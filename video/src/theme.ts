/**
 * Every measurement here was taken from the original video (video/reference/reference.mov,
 * scaled to 684 x 512). See README "How the reference was measured".
 */
export const VIDEO = { width: 684, height: 512, fps: 30 } as const;

/** Colours as they decode from the original file (its near-white has a faint magenta cast). */
export const COLORS = {
  background: '#FCF9FC',
  titleBar: '#EDEBEE',
  titleBarLine: '#DCD9DC',
  windowContent: '#FAF6FA',
  titleText: '#2B292B',
  caption: '#474447',
  captionText: '#FFFFFF',
  red: '#FD7462',
  yellow: '#FFB72A',
  green: '#1FB13E',
} as const;

export const FONT = 'Inter, "Inter Display", system-ui, sans-serif';

/**
 * The macOS-style window. Width, horizontal position, title bar height, corner radius, traffic
 * lights and title size are the notes.html / notes.pdf windows' (212-868 px of 1078 wide in the
 * original). The app window is 22 px taller than those so whole app screens fit; its vertical
 * centre (y = 240) is the same.
 */
export const WINDOW = {
  left: 134.5,
  top: 40,
  width: 416.3,
  titleBar: 26.6,
  contentHeight: 373.4,
  radius: 7,
  trafficDiameter: 8.6,
  trafficFirstX: 15.2, // centre of the red light, from the window's left edge
  trafficGap: 14.3,
  titleSize: 10.5,
  /** Centre the window (and caption) scale around while opening / closing. */
  originX: 342.6,
  originY: 240,
} as const;

/** App screenshots are captured at this CSS viewport and scaled into the window. */
export const APP_VIEWPORT = { width: 760, height: 682 } as const;
export const APP_SCALE = WINDOW.width / APP_VIEWPORT.width;

/** Bottom caption ("a photo of my notes." in the original: 404-675 x 705-759 of 1078 x 806). */
export const CAPTION = {
  centerX: 342,
  top: 447.3,
  height: 34.3,
  paddingX: 15.5,
  fontSize: 14.6,
  fontWeight: 700,
} as const;
