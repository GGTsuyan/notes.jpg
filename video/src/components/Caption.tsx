import React from 'react';
import { CAPTION, COLORS, FONT } from '../theme';

/**
 * The original's bottom caption: a small dark rectangle, white bold lowercase text, centred near
 * the bottom ("a photo of my notes.", "now it's a reviewer.", ...). Square corners, no shadow.
 */
export const Caption: React.FC<{ text: string; opacity: number }> = ({ text, opacity }) => (
  <div
    style={{
      position: 'absolute',
      left: 0,
      right: 0,
      top: CAPTION.top,
      display: 'flex',
      justifyContent: 'center',
      opacity,
    }}
  >
    <div
      style={{
        height: CAPTION.height,
        padding: `0 ${CAPTION.paddingX}px`,
        background: COLORS.caption,
        color: COLORS.captionText,
        fontFamily: FONT,
        fontWeight: CAPTION.fontWeight,
        fontSize: CAPTION.fontSize,
        letterSpacing: '-0.005em',
        display: 'flex',
        alignItems: 'center',
        whiteSpace: 'nowrap',
      }}
    >
      {text}
    </div>
  </div>
);
