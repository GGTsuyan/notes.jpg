import React from 'react';

/**
 * The original's black arrow cursor: ~16 px tall black body with a ~1 px white outline and a
 * faint shadow, at 684 x 512 (measured on original frame 1040). `x`/`y` is the tip.
 */
export const Cursor: React.FC<{ x: number; y: number; scale?: number }> = ({ x, y, scale = 1 }) => (
  <svg
    width={14 * scale}
    height={21 * scale}
    viewBox="-1.5 -1.5 14 21"
    style={{
      position: 'absolute',
      left: x - 0.5 * scale,
      top: y - 0.5 * scale,
      overflow: 'visible',
      filter: 'drop-shadow(0px 0.6px 0.9px rgba(0,0,0,0.28))',
    }}
  >
    <path
      d="M0 0 L0 15.2 L3.6 11.9 L6.1 17.6 L8.6 16.5 L6.2 10.9 L10.9 10.9 Z"
      fill="#000"
      stroke="#fff"
      strokeWidth={1.25}
      strokeLinejoin="round"
    />
  </svg>
);
