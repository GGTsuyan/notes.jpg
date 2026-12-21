import React from 'react';
import { Img, staticFile } from 'remotion';
import { FONT } from '../theme';

export type FileKind = 'jpg' | 'pdf' | 'html' | 'docx' | 'zip';

const BADGE: Record<Exclude<FileKind, 'jpg'>, { label: string; color: string }> = {
  pdf: { label: 'PDF', color: '#EE5A3F' },
  html: { label: 'HTML', color: '#1F63D8' },
  docx: { label: 'DOCX', color: '#1D4FA8' },
  zip: { label: 'ZIP', color: '#6E6C70' },
};

/**
 * The original's file icons at their large (selected) size: a light grey rounded-square backing
 * (306 x 306 px of 1078, radius ~36) holding the file preview. Size is the backing's side in px.
 * jpg: the handwritten photo with a thin white border. Others: a page with a folded corner and a
 * coloured extension badge (measured from original frames 12.0 s - 23.0 s).
 */
export const FileIcon: React.FC<{ kind: FileKind; size: number; backing?: boolean }> = ({
  kind,
  size,
  backing = true,
}) => {
  const u = size / 194; // 194 px = backing side at 684 x 512
  const page = { w: 124 * u, h: 160.5 * u };
  return (
    <div
      style={{
        position: 'relative',
        width: size,
        height: size,
        borderRadius: 23 * u,
        background: backing ? '#E6E3E6' : 'transparent',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {kind === 'jpg' ? (
        <div
          style={{
            width: 126 * u,
            height: 160 * u,
            background: '#fff',
            padding: 4 * u,
            boxSizing: 'border-box',
            boxShadow: `0 ${1 * u}px ${3 * u}px rgba(0,0,0,0.18)`,
          }}
        >
          <Img
            src={staticFile('wave-motion-page.jpg')}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        </div>
      ) : (
        <div style={{ position: 'relative', width: page.w, height: page.h }}>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: '#FAFAFB',
              clipPath: `polygon(0 0, ${page.w - 27 * u}px 0, 100% ${27 * u}px, 100% 100%, 0 100%)`,
              boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
            }}
          />
          <div
            style={{
              position: 'absolute',
              right: 0,
              top: 0,
              width: 27 * u,
              height: 27 * u,
              background: '#E2E0E4',
              clipPath: 'polygon(0 0, 100% 100%, 0 100%)',
            }}
          />
          <PageLines kind={kind} k={page.w / 196} />
          <div
            style={{
              position: 'absolute',
              left: -15 * (page.w / 196),
              top: 165 * (page.w / 196),
              height: 55 * (page.w / 196),
              padding: `0 ${11 * (page.w / 196)}px`,
              borderRadius: 8 * (page.w / 196),
              background: BADGE[kind].color,
              color: '#fff',
              fontFamily: FONT,
              fontWeight: 700,
              fontSize: 27 * (page.w / 196),
              display: 'flex',
              alignItems: 'center',
              boxShadow: '0 1px 2px rgba(0,0,0,0.15)',
            }}
          >
            {BADGE[kind].label}
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * The page preview inside a document icon, in units of the original's 196 px-wide page (1078 px
 * frame): a dark title block for PDF, then a short blue heading line and grey text lines per
 * section. HTML and DOCX use the same rhythm with their own heading colours.
 */
const PageLines: React.FC<{ kind: Exclude<FileKind, 'jpg'>; k: number }> = ({ kind, k }) => {
  const line = (x: number, y: number, w: number, h: number, c: string) => (
    <div
      key={`${x}-${y}-${w}`}
      style={{ position: 'absolute', left: x * k, top: y * k, width: w * k, height: h * k, background: c, borderRadius: h * k / 2 }}
    />
  );
  if (kind === 'zip') {
    return (
      <>
        {Array.from({ length: 8 }, (_, i) => line(i % 2 ? 98 : 88, 8 + i * 14, 10, 6, '#4A484C'))}
        <div style={{ position: 'absolute', left: 88 * k, top: 128 * k, width: 18 * k, height: 26 * k, border: `${3 * k}px solid #4A484C`, borderRadius: 3 * k, boxSizing: 'border-box' }} />
      </>
    );
  }
  const heading = kind === 'pdf' ? '#2F5FC4' : kind === 'html' ? '#2F6BE0' : '#2A56B0';
  const grey = '#C9C7CC';
  const sections = [
    [65, [142, 124, 138]],
    [109, [133, 116, 143, 100]],
    [161, [141, 119, 131]],
  ] as const;
  return (
    <>
      {kind === 'pdf' ? (
        <div style={{ position: 'absolute', left: 16 * k, top: 16 * k, width: 134 * k, height: 35 * k, background: '#151416', borderRadius: 2 * k }}>
          {line(7, 8, 70, 4, '#FFFFFF')}
          {line(7, 20, 43, 3, '#8E8C90')}
        </div>
      ) : (
        <>
          {line(19, 20, 80, 5, '#2B292C')}
          {line(19, 32, 50, 3, '#9C9A9E')}
        </>
      )}
      {sections.map(([y, widths]) =>
        [line(19, y, 35, 3, heading), ...widths.map((w, i) => line(19, y + 10 + i * 9.5, w, 3, grey))],
      )}
    </>
  );
};
