import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { Caption } from '../../components/Caption';
import { Cursor } from '../../components/Cursor';
import { MacWindow } from '../../components/MacWindow';
import { TypingText } from '../../components/TypingText';
import { COLORS } from '../../theme';
import { IconView } from '../components/IconView';
import { WindowContent } from '../components/WindowContents';
import { ICON_CURSOR_SCALE, WINDOWS } from '../geometry';
import {
  CLOSE_BLUR,
  CLOSE_OPACITY,
  CLOSE_SCALES,
  HOOK_LINES,
  INTRO_CAPTION,
  OPEN_BLUR,
  OPEN_OPACITY,
  OPEN_SCALES,
  ORIGINAL_WINDOWS,
  PHOTO_OPEN_BLUR,
  PHOTO_OPEN_OPACITY,
  PHOTO_OPEN_SCALES,
  hookAt,
  iconAt,
  originalCursorAt,
  type CaptionTiming,
} from '../originalTimeline';

/** Windows open around this point (measured on the PDF, HTML and ZIP windows) ... */
const OPEN_ORIGIN = { x: 352, y: 266 };
/** ... the photo window around the click, and all of them close around this one. */
const PHOTO_ORIGIN = { x: 352, y: 252 };
const CLOSE_ORIGIN = { x: 342, y: 230 };

const at = <T,>(arr: readonly T[], i: number) => arr[Math.min(Math.max(i, 0), arr.length - 1)];

export const captionOpacity = (c: CaptionTiming, f: number) =>
  interpolate(f, [c.in - 1, c.inEnd, c.out, c.outEnd], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

/**
 * The original's first 26.2 s (frames 0-786), rebuilt natively: typing hook, notes.jpg, the
 * handwritten page, and the PDF / HTML / Word / ZIP windows with their renames. All timing comes
 * from originalTimeline.ts.
 */
export const OriginalPart: React.FC = () => {
  const f = useCurrentFrame();
  const hook = hookAt(f);
  const icon = iconAt(f);
  const win = ORIGINAL_WINDOWS.find((w) => f >= w.open && f < w.gone);
  const cursor = originalCursorAt(f);

  let winLayer: React.ReactNode = null;
  let cursorScale = icon ? ICON_CURSOR_SCALE * icon.zoom : 1;
  if (win) {
    const rect = WINDOWS[win.kind];
    const closing = f >= win.closeStart;
    const i = f - win.open;
    const c = f - win.closeStart;
    const photo = win.kind === 'photo';
    const scale = closing ? at(CLOSE_SCALES, c) : at(photo ? PHOTO_OPEN_SCALES : OPEN_SCALES, i);
    const opacity = closing ? at(CLOSE_OPACITY, c) : at(photo ? PHOTO_OPEN_OPACITY : OPEN_OPACITY, i);
    const blur = closing ? at(CLOSE_BLUR, c) : at(photo ? PHOTO_OPEN_BLUR : OPEN_BLUR, i);
    const origin = closing ? CLOSE_ORIGIN : photo ? PHOTO_ORIGIN : OPEN_ORIGIN;
    cursorScale = scale;
    winLayer = (
      <AbsoluteFill
        style={{
          transformOrigin: `${origin.x}px ${origin.y}px`,
          scale: String(scale),
          opacity,
          filter: blur ? `blur(${blur}px)` : undefined,
        }}
      >
        <MacWindow
          title={rect.title}
          left={rect.left}
          top={rect.top}
          width={rect.width}
          contentHeight={rect.contentHeight}
          addressBar={'addressBar' in rect ? rect.addressBar : false}
        >
          <WindowContent kind={win.kind} width={rect.width} frame={f} />
        </MacWindow>
        <Caption text={win.caption.text} opacity={captionOpacity(win.caption, f)} />
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill style={{ background: COLORS.background }}>
      {hook ? <TypingText line={HOOK_LINES[hook.line]} steps={[[0, hook.text]]} fontSize={hook.line === 0 ? 31 : 32} /> : null}
      {icon && !win ? <IconView state={icon} /> : null}
      {f >= INTRO_CAPTION.in - 1 && f <= INTRO_CAPTION.outEnd ? (
        <Caption text={INTRO_CAPTION.text} opacity={captionOpacity(INTRO_CAPTION, f)} />
      ) : null}
      {winLayer}
      {cursor ? <Cursor x={cursor.x} y={cursor.y} scale={cursorScale} /> : null}
    </AbsoluteFill>
  );
};
