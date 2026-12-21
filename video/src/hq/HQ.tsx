import React from 'react';
import { AbsoluteFill, Sequence } from 'remotion';
import { COLORS } from '../theme';
import { DESIGN, STAGE_OFFSET_Y, STAGE_SCALE } from './geometry';
import { NEW_HQ } from './newTimeline';
import { ENDING_LENGTH } from './originalTimeline';
import { EndingHQ } from './scenes/EndingHQ';
import { NewSectionHQ } from './scenes/NewSectionHQ';
import { OriginalPart } from './scenes/OriginalPart';

/** Frames of the rebuilt original before the new section (original 0-786, unchanged timing). */
export const HQ_ORIGINAL_LENGTH = 787;
export const HQ_TOTAL = HQ_ORIGINAL_LENGTH + NEW_HQ.length + ENDING_LENGTH;

/**
 * Everything is laid out in the original's 684 x 512 coordinates and drawn natively; this stage
 * scales it to the output size, so text, icons, windows and the cursor are rendered at full
 * resolution (no video or upscaled frames anywhere).
 */
export const Stage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <AbsoluteFill style={{ background: COLORS.background, overflow: 'hidden' }}>
    <div
      style={{
        position: 'absolute',
        left: 0,
        top: STAGE_OFFSET_Y,
        width: DESIGN.width,
        height: DESIGN.height,
        transformOrigin: '0 0',
        scale: String(STAGE_SCALE),
        overflow: 'hidden',
      }}
    >
      {children}
    </div>
  </AbsoluteFill>
);

export const HQTimeline: React.FC = () => (
  <>
    <Sequence durationInFrames={HQ_ORIGINAL_LENGTH} name="Original 0:00-0:26, rebuilt (hook, notes.jpg, PDF, HTML, Word, ZIP)">
      <OriginalPart />
    </Sequence>
    <Sequence from={HQ_ORIGINAL_LENGTH} durationInFrames={NEW_HQ.length} name="New: review editor, flashcards, quiz, dashboard">
      <NewSectionHQ />
    </Sequence>
    <Sequence from={HQ_ORIGINAL_LENGTH + NEW_HQ.length} durationInFrames={ENDING_LENGTH} name="Original ending, rebuilt">
      <EndingHQ />
    </Sequence>
  </>
);

export const NotesJpgLaunchHQ: React.FC = () => (
  <Stage>
    <HQTimeline />
  </Stage>
);
