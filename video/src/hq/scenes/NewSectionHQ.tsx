import React from 'react';
import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Caption } from '../../components/Caption';
import { Cursor } from '../../components/Cursor';
import { MacWindow } from '../../components/MacWindow';
import { COLORS, WINDOW } from '../../theme';
import { WINDOWS } from '../geometry';
import {
  CAPTION_FADE,
  NEW_CLOSE_BLUR,
  NEW_CLOSE_OPACITY,
  NEW_CLOSE_SCALES,
  NEW_HQ,
  NEW_OPEN_SCALES,
  type CursorKey,
} from '../newTimeline';
import type { Point } from '../originalTimeline';

const ALL = Array.from(new Set(NEW_HQ.screens.map((s) => s.src)));
const screenAt = (f: number) => {
  let src = NEW_HQ.screens[0].src;
  for (const s of NEW_HQ.screens) if (s.frame <= f) src = s.src;
  return src;
};

export const cursorOnKeys = (keys: CursorKey[], f: number): Point => {
  let p: Point = keys[0].a;
  for (const k of keys) {
    if (f < k.from) break;
    if (f >= k.to) {
      p = k.b;
      continue;
    }
    const t = interpolate(f, [k.from, k.to], [0, 1], {
      easing: k.easeOutOnly ? Easing.bezier(0.3, 0.24, 0.3, 1) : Easing.bezier(0.42, 0, 0.3, 1),
    });
    return { x: k.a.x + (k.b.x - k.a.x) * t, y: k.a.y + (k.b.y - k.a.y) * t };
  }
  return p;
};

/**
 * The new section in the original's window language: the review editor, a flashcard, one quiz
 * question and the study dashboard, on real high-resolution screenshots of the deployed app.
 */
export const NewSectionHQ: React.FC = () => {
  const f = useCurrentFrame();
  const closing = NEW_HQ.closeAt >= 0 && f >= NEW_HQ.closeAt;
  const ci = Math.min(f - NEW_HQ.closeAt, NEW_CLOSE_SCALES.length - 1);
  const scale = closing ? NEW_CLOSE_SCALES[ci] : NEW_OPEN_SCALES[Math.min(f, NEW_OPEN_SCALES.length - 1)];
  const current = screenAt(f);
  const hidden = NEW_HQ.hidden.some(([a, b]) => f >= a && f < b);
  const c = cursorOnKeys(NEW_HQ.cursor, f);
  const w = WINDOWS.app;
  return (
    <AbsoluteFill style={{ background: COLORS.background }}>
      <AbsoluteFill
        style={{
          transformOrigin: `${WINDOW.originX}px ${WINDOW.originY}px`,
          scale: String(scale),
          opacity: closing ? NEW_CLOSE_OPACITY[ci] : 1,
          filter: closing && NEW_CLOSE_BLUR[ci] ? `blur(${NEW_CLOSE_BLUR[ci]}px)` : undefined,
        }}
      >
        <MacWindow title={w.title} left={w.left} top={w.top} width={w.width} contentHeight={w.contentHeight}>
          {ALL.map((src) => (
            <Img
              key={src}
              src={staticFile(`hq/app/${src}.jpg`)}
              style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', opacity: src === current ? 1 : 0 }}
            />
          ))}
        </MacWindow>
        {NEW_HQ.captions.map((cap) => {
          const out = Number.isFinite(cap.out) ? cap.out : NEW_HQ.closeAt;
          if (f < cap.in || f >= out + CAPTION_FADE) return null;
          const o = interpolate(f, [cap.in, cap.in + CAPTION_FADE, out, out + CAPTION_FADE], [0, 1, 1, 0], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });
          return <Caption key={cap.text} text={cap.text} opacity={o} />;
        })}
      </AbsoluteFill>
      {hidden ? null : <Cursor x={c.x} y={c.y} scale={closing ? 1 : scale} />}
    </AbsoluteFill>
  );
};
