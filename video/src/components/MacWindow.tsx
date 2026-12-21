import React from 'react';
import { COLORS, FONT, WINDOW } from '../theme';

/**
 * The original's macOS-style window: light grey title bar, three traffic lights upper-left,
 * file name centred, near-white content, rounded corners, soft drop shadow.
 */
export const MacWindow: React.FC<{
  title: string;
  left?: number;
  top?: number;
  width?: number;
  contentHeight?: number;
  /** The notes.html window shows its name in a white address field, like a browser. */
  addressBar?: boolean;
  children: React.ReactNode;
}> = ({
  title,
  left = WINDOW.left,
  top = WINDOW.top,
  width = WINDOW.width,
  contentHeight = WINDOW.contentHeight,
  addressBar = false,
  children,
}) => (
  <div
    style={{
      position: 'absolute',
      left,
      top,
      width,
      height: WINDOW.titleBar + contentHeight,
      borderRadius: WINDOW.radius,
      overflow: 'hidden',
      background: COLORS.windowContent,
      boxShadow:
        '0 0 0 0.5px rgba(0,0,0,0.07), 0 4px 12px rgba(40,30,40,0.10), 0 12px 32px rgba(40,30,40,0.08)',
    }}
  >
    <div
      style={{
        position: 'relative',
        height: WINDOW.titleBar,
        background: COLORS.titleBar,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: FONT,
        fontWeight: 600,
        fontSize: WINDOW.titleSize,
        color: COLORS.titleText,
        letterSpacing: '-0.005em',
      }}
    >
      {[COLORS.red, COLORS.yellow, COLORS.green].map((c, i) => (
        <div
          key={c}
          style={{
            position: 'absolute',
            left: WINDOW.trafficFirstX + i * WINDOW.trafficGap - WINDOW.trafficDiameter / 2,
            top: WINDOW.titleBar / 2 - WINDOW.trafficDiameter / 2,
            width: WINDOW.trafficDiameter,
            height: WINDOW.trafficDiameter,
            borderRadius: '50%',
            background: c,
          }}
        />
      ))}
      {addressBar ? (
        <div
          style={{
            width: width * 0.4755,
            height: WINDOW.titleBar * 0.647,
            borderRadius: 4,
            background: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontWeight: 500,
          }}
        >
          {title}
        </div>
      ) : (
        title
      )}
    </div>
    <div style={{ position: 'relative', height: contentHeight, overflow: 'hidden' }}>{children}</div>
  </div>
);
