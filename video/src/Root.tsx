import React from 'react';
import { Composition } from 'remotion';
import { Main } from './scenes/Main';
import { Recreation } from './scenes/Recreation';
import { TOTAL_FRAMES } from './timeline';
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
  </>
);
