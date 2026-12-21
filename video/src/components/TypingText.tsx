import React from 'react';
import { useCurrentFrame } from 'remotion';
import { FONT } from '../theme';

/**
 * The opening hook: bold, dark, lowercase text typed and deleted one character at a time with a
 * thin caret. As in the original, the text does not re-centre while it is typed: it starts at the
 * left edge of where the finished `line` sits centred on screen (e.g. x = 171 for "what if you had
 * one file"). `steps` are [frame, text] keyframes, so the original's rhythm can be copied exactly.
 */
export const TypingText: React.FC<{
  line: string;
  steps: Array<[number, string]>;
  fontSize?: number;
}> = ({ line, steps, fontSize = 31 }) => {
  const frame = useCurrentFrame();
  let text = '';
  for (const [f, t] of steps) if (frame >= f) text = t;
  const style: React.CSSProperties = {
    fontFamily: FONT,
    fontWeight: 700,
    fontSize,
    color: '#121012',
    letterSpacing: '-0.012em',
    whiteSpace: 'pre',
  };
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div style={{ position: 'relative' }}>
        <span style={{ ...style, visibility: 'hidden' }}>{line}</span>
        <div style={{ position: 'absolute', left: 0, top: 0, display: 'flex', alignItems: 'center', height: '100%' }}>
          <span style={style}>{text}</span>
          <span
            style={{
              display: 'inline-block',
              width: 1.4,
              height: fontSize * 1.08,
              marginLeft: 1.5,
              background: '#121012',
            }}
          />
        </div>
      </div>
    </div>
  );
};
