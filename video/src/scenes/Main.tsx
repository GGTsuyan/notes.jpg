import React from 'react';
import { AbsoluteFill, Easing, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Cursor } from '../components/Cursor';
import { COLORS } from '../theme';
import {
  HANDOFF,
  NEW,
  NEW_LENGTH,
  ORIGINAL_A_END,
  ORIGINAL_B_START,
  TIMELINE,
  type Point,
} from '../timeline';
import { NewFeatures } from './NewFeatures';
import { ensureFonts } from '../fonts';

ensureFonts();

const ORIGINAL = staticFile('original-684x512.mp4');

/** Cursor position at a frame of the new section (frames past its end = the hand-off glide). */
const cursorAt = (f: number): Point => {
  let p: Point = NEW.cursor[0].a;
  for (const k of NEW.cursor) {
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

export const Main: React.FC = () => {
  const frame = useCurrentFrame();
  const rel = frame - ORIGINAL_A_END;
  const showCursor =
    rel >= 0 &&
    rel < NEW_LENGTH + HANDOFF.frames &&
    !NEW.cursorHidden.some(([a, b]) => rel >= a && rel < b);
  const inHandoff = rel >= NEW_LENGTH && rel < NEW_LENGTH + HANDOFF.frames;
  const c = showCursor ? cursorAt(rel) : null;

  return (
    <AbsoluteFill style={{ background: COLORS.background }}>
      <Sequence from={TIMELINE.originalA.from} durationInFrames={TIMELINE.originalA.duration} name="Original 0:00-0:26 (hook, notes.jpg, PDF, HTML, DOCX, ZIP)">
        <OffthreadVideo src={ORIGINAL} muted />
      </Sequence>
      <Sequence from={TIMELINE.newSection.from} durationInFrames={TIMELINE.newSection.duration} name="New: review, study, progress">
        <NewFeatures />
      </Sequence>
      <Sequence from={TIMELINE.originalB.from} durationInFrames={TIMELINE.originalB.duration} name="Original ending (notes.jpg, one file. every format.)">
        <OffthreadVideo src={ORIGINAL} muted trimBefore={ORIGINAL_B_START} />
        {inHandoff ? (
          <div
            style={{
              position: 'absolute',
              left: HANDOFF.patch.x,
              top: HANDOFF.patch.y,
              width: HANDOFF.patch.width,
              height: HANDOFF.patch.height,
              background: COLORS.background,
            }}
          />
        ) : null}
      </Sequence>
      {c ? <Cursor x={c.x} y={c.y} /> : null}
    </AbsoluteFill>
  );
};
