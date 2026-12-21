import React from 'react';
import { Composition } from 'remotion';
import { Main } from './scenes/Main';
import { Recreation } from './scenes/Recreation';
import { TOTAL_FRAMES } from './timeline';
import { OriginalPart } from './hq/scenes/OriginalPart';
import { HQ_TOTAL, HQTimeline, NotesJpgLaunchHQ } from './hq/HQ';
import { OUTPUT } from './hq/geometry';
import { ensureFonts } from './fonts';

ensureFonts();
import { VIDEO } from './theme';

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="NotesJpgLaunch"
      component={Main}
      durationInFrames={TOTAL_FRAMES}
      fps={VIDEO.fps}
      width={VIDEO.width}
      height={VIDEO.height}
    />
    {/* Component check against the original (see README, "Side-by-side comparison"). */}
    <Composition
      id="Recreation"
      component={Recreation}
      durationInFrames={1}
      fps={VIDEO.fps}
      width={VIDEO.width}
      height={VIDEO.height}
      defaultProps={{ shot: 'hook' as const }}
    />
    {/* HQ remaster: 1440 x 1080, everything rebuilt natively (src/hq). */}
    <Composition
      id="NotesJpgLaunchHQ"
      component={NotesJpgLaunchHQ}
      durationInFrames={HQ_TOTAL}
      fps={OUTPUT.fps}
      width={OUTPUT.width}
      height={OUTPUT.height}
    />
    {/* The same timeline at the original's 684 x 512, for frame-by-frame comparison with it. */}
    <Composition
      id="HQDesignSize"
      component={HQTimeline}
      durationInFrames={HQ_TOTAL}
      fps={VIDEO.fps}
      width={VIDEO.width}
      height={VIDEO.height}
    />
    {/* HQ remaster checks: the rebuilt original at its own 684 x 512 size, for side-by-side QA. */}
    <Composition
      id="HQOriginalPartDesign"
      component={OriginalPart}
      durationInFrames={787}
      fps={VIDEO.fps}
      width={VIDEO.width}
      height={VIDEO.height}
    />
  </>
);
