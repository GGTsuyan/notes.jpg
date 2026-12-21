import React from 'react';
import { AbsoluteFill, Img, staticFile } from 'remotion';
import { Caption } from '../components/Caption';
import { Cursor } from '../components/Cursor';
import { FileIcon } from '../components/FileIcon';
import { FilenameLabel } from '../components/FilenameLabel';
import { MacWindow } from '../components/MacWindow';
import { TypingText } from '../components/TypingText';
import { ensureFonts } from '../fonts';
import { COLORS, FONT } from '../theme';

ensureFonts();

export type Shot = 'hook' | 'photo' | 'pdf' | 'window';

/**
 * Rebuilds single frames of the original with the reusable components, for the side-by-side
 * check in qa/compare (original frame | this | difference). Not part of the launch video itself:
 * the original's own frames are used there.
 *   hook   - original frame 45  (1.5 s)  "what if you had one fil|"
 *   photo  - original frame 165 (5.5 s)  notes.jpg + "a photo of my notes."
 *   pdf    - original frame 390 (13.0 s) selected notes.pdf
 *   window - original frame 520 (17.33 s) notes.html window chrome + "now a study site."
 */
export const Recreation: React.FC<{ shot: Shot }> = ({ shot }) => (
  <AbsoluteFill style={{ background: COLORS.background }}>
    {shot === 'hook' ? <TypingText line="what if you had one file" steps={[[0, 'what if you had one fil']]} /> : null}
    {shot === 'photo' ? (
      <>
        <div style={{ position: 'absolute', left: 276.6, top: 146.6, width: 132, height: 172 }}>
          <div
            style={{
              width: '100%',
              height: '100%',
              background: '#fff',
              padding: 5,
              boxSizing: 'border-box',
              boxShadow: '0 1px 4px rgba(0,0,0,0.16)',
            }}
          >
            <Img
              src={staticFile('wave-motion-page.jpg')}
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
          </div>
        </div>
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 340,
            textAlign: 'center',
            fontFamily: FONT,
            fontSize: 25,
            fontWeight: 400,
            color: '#1E1C1E',
          }}
        >
          notes.jpg
        </div>
        <Caption text="a photo of my notes." opacity={1} />
      </>
    ) : null}
    {shot === 'pdf' ? (
      <>
        <div style={{ position: 'absolute', left: 245.5, top: 135.8 }}>
          <FileIcon kind="pdf" size={194} />
        </div>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 335, display: 'flex', justifyContent: 'center' }}>
          <FilenameLabel name="notes.pdf" selected fontSize={22} />
        </div>
        <Cursor x={353} y={341} scale={1.6} />
      </>
    ) : null}
    {shot === 'window' ? (
      <>
        <MacWindow title="notes.html" top={50.8} contentHeight={351.4} addressBar>
          <div />
        </MacWindow>
        <Caption text="now a study site." opacity={1} />
        <Cursor x={149.5} y={63} />
      </>
    ) : null}
  </AbsoluteFill>
);
