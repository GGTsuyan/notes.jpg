import React from 'react';
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Caption } from '../components/Caption';
import { MacWindow } from '../components/MacWindow';
import {
  CAPTION_FADE,
  CLOSE_BLUR,
  CLOSE_OPACITY,
  CLOSE_SCALES,
  NEW,
  OPEN_SCALES,
} from '../timeline';
import { COLORS, WINDOW } from '../theme';

/** Every app screen used, so they are all preloaded (no flashes when a screen changes). */
const ALL_SCREENS = Array.from(new Set(NEW.screens.map((s) => s.src)));

const screenAt = (frame: number) => {
  let src = NEW.screens[0].src;
  for (const s of NEW.screens) if (s.frame <= frame) src = s.src;
  return src;
};

/**
 * The new section: notes.jpg opens as the app (same window, opening and closing as the
 * original's window in this slot), the cursor works through real screens of the app, and the
 * captions follow the original's treatment. The cursor is drawn by the parent (see Main).
 */
export const NewFeatures: React.FC = () => {
  const frame = useCurrentFrame();
  const closing = NEW.closeAt >= 0 && frame >= NEW.closeAt;
  const ci = Math.min(frame - NEW.closeAt, CLOSE_SCALES.length - 1);
  const scale = closing ? CLOSE_SCALES[ci] : OPEN_SCALES[Math.min(frame, OPEN_SCALES.length - 1)];
  const opacity = closing ? CLOSE_OPACITY[ci] : 1;
  const blur = closing ? CLOSE_BLUR[ci] : 0;
  const current = screenAt(frame);

  return (
    <AbsoluteFill style={{ background: COLORS.background }}>
      <AbsoluteFill
        style={{
          transformOrigin: `${WINDOW.originX}px ${WINDOW.originY}px`,
          scale: String(scale),
          opacity,
          filter: blur ? `blur(${blur}px)` : undefined,
        }}
      >
        <MacWindow title="notes.jpg">
          {ALL_SCREENS.map((src) => (
            <Img
              key={src}
              src={staticFile(`app/${src}.jpg`)}
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: '100%',
                height: '100%',
                opacity: src === current ? 1 : 0,
              }}
            />
          ))}
        </MacWindow>
        {NEW.captions.map((c) => {
          const out = Number.isFinite(c.out) ? c.out : NEW.closeAt;
          if (frame < c.in || frame >= out + CAPTION_FADE) return null;
          const o = interpolate(
            frame,
            [c.in, c.in + CAPTION_FADE, out, out + CAPTION_FADE],
            [0, 1, 1, 0],
            { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
          );
          return <Caption key={c.text} text={c.text} opacity={o} />;
        })}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
