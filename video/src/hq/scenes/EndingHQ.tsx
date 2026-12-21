import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { Caption } from '../../components/Caption';
import { Cursor } from '../../components/Cursor';
import { COLORS } from '../../theme';
import { IconView } from '../components/IconView';
import { ICON_CURSOR_SCALE } from '../geometry';
import { NEW_HQ } from '../newTimeline';
import { ENDING_CAPTION, endingCursorAt, endingIconAt } from '../originalTimeline';
import { captionOpacity } from './OriginalPart';

/** Frames (from the ending's start) the cursor takes to glide from our close button into the original's path. */
const HANDOFF = 13;

/**
 * The original ending (original frames 1038-1184), rebuilt: the small selected notes.jpg, which
 * is let go and zooms up to the final notes.jpg / 1.1 MB with "one file. 1.1 MB. every format.",
 * then fades out.
 */
export const EndingHQ: React.FC = () => {
  const e = useCurrentFrame();
  const icon = endingIconAt(e);
  let cursor = endingCursorAt(e);
  if (cursor && e < HANDOFF) {
    const to = endingCursorAt(HANDOFF)!;
    const t = e / HANDOFF;
    const s = t * t * (3 - 2 * t);
    const from = NEW_HQ.endCursor;
    cursor = { x: from.x + (to.x - from.x) * s, y: from.y + (to.y - from.y) * s };
  }
  return (
    <AbsoluteFill style={{ background: COLORS.background }}>
      <IconView state={icon} />
      <Caption text={ENDING_CAPTION.text} opacity={captionOpacity(ENDING_CAPTION, e)} />
      {cursor ? <Cursor x={cursor.x} y={cursor.y} scale={Math.max(1, ICON_CURSOR_SCALE * icon.zoom)} /> : null}
    </AbsoluteFill>
  );
};
