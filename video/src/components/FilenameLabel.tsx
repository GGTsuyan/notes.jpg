import React from 'react';
import { FONT } from '../theme';

/**
 * File name under an icon. `selected` = the original's blue selection pill with white text;
 * otherwise dark text on the background. Font size is the selected-icon size (21 px at 684).
 */
export const FilenameLabel: React.FC<{ name: string; selected: boolean; fontSize?: number }> = ({
  name,
  selected,
  fontSize = 21,
}) => (
  <div
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      height: fontSize * 1.82,
      padding: `0 ${fontSize * 0.55}px`,
      borderRadius: fontSize * 0.38,
      background: selected ? '#1F63E0' : 'transparent',
      color: selected ? '#fff' : '#1E1C1E',
      fontFamily: FONT,
      fontWeight: 500,
      fontSize,
    }}
  >
    {name}
  </div>
);
