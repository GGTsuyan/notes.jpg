import React from 'react';
import { Img, staticFile } from 'remotion';
import data from '../../../capture/wave-motion-assignment.json';
import { FONT } from '../../theme';
import { HTML_STATES, type WindowKind } from '../originalTimeline';

/**
 * What each of the original's windows shows, rebuilt at full resolution:
 *  photo - the handwritten page (public/hq/notes-photo.jpg, see README)
 *  pdf   - page 1 of the app's real PDF export of these notes, rendered at 300 dpi
 *  html  - the app's real exported study site (notes.html), screenshotted at 3.6x
 *  docx  - the real Word export's text, laid out as the original's Word window shows it
 *  zip   - the real ZIP export's file list and sizes
 * Every window's content box is `width` design px wide.
 */
export const WindowContent: React.FC<{ kind: WindowKind; width: number; frame: number }> = ({ kind, width, frame }) => {
  if (kind === 'photo') return <Fill src="hq/notes-photo.jpg" />;
  if (kind === 'pdf') {
    // Today's PDF export sets its type a little smaller than the version in the original video,
    // so the page is shown at 1.1x (side margins trimmed evenly, no text cut).
    const z = 1.1;
    return <Img src={staticFile('hq/pdf-page-1.jpg')} style={{ position: 'absolute', left: -(width * (z - 1)) / 2, top: -12, width: width * z }} />;
  }
  if (kind === 'html') {
    let src = HTML_STATES[0].src;
    for (const s of HTML_STATES) if (frame >= s.from) src = s.src;
    return (
      <>
        {HTML_STATES.map((s) => (
          <Img
            key={s.src}
            src={staticFile(`hq/html/${s.src}.jpg`)}
            style={{ position: 'absolute', left: 0, top: 0, width, opacity: s.src === src ? 1 : 0 }}
          />
        ))}
      </>
    );
  }
  if (kind === 'docx') return <DocxPage width={width} />;
  return <ZipList />;
};

const Fill: React.FC<{ src: string }> = ({ src }) => (
  <Img src={staticFile(src)} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
);

// ---------------------------------------------------------------------------------------------
// Word window: grey surround, white page, the export's text. Laid out in the original's 1078 px
// frame units (its Word window is 662 px wide there) and scaled to the window.

const D = { windowWidth: 680 } as const;

const DocxPage: React.FC<{ width: number }> = ({ width }) => {
  const k = width / D.windowWidth;
  const counts = `${data.topics.length} topics · ${data.definitions.length} definitions · ${data.flashcards.length} flashcards · ${data.quiz.length} questions`;
  return (
    <div style={{ position: 'absolute', inset: 0, background: '#EAE8EB' }}>
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: D.windowWidth,
          transformOrigin: '0 0',
          scale: String(k),
          fontFamily: FONT,
          color: '#1B1A1C',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 34,
            top: 21.5,
            width: 612,
            height: 1200,
            background: '#FFFFFF',
            boxShadow: '0 0 0 0.6px rgba(0,0,0,0.06)',
            padding: '48px 53px 0 53px',
            boxSizing: 'border-box',
          }}
        >
          <div style={{ fontSize: 30.5, fontWeight: 700, letterSpacing: '-0.012em', lineHeight: 1.15 }}>{data.title}</div>
          <div style={{ fontSize: 16, color: '#6E6B70', marginTop: 6 }}>{data.subject}</div>
          <div style={{ fontSize: 11.6, color: '#57545A', marginTop: 4 }}>{counts}</div>
          <div style={{ fontSize: 21, fontWeight: 700, marginTop: 23, paddingBottom: 6, borderBottom: '1px solid #D9D6DA' }}>Topics</div>
          {data.topics.map((t, i) => (
            <div key={t.id} style={{ marginTop: i === 0 ? 14 : 13 }}>
              <div style={{ fontSize: 16, fontWeight: 700 }}>
                {i + 1}. {t.title}
              </div>
              <div style={{ fontSize: 12.6, lineHeight: '17.5px', marginTop: 5 }}>{t.summary}</div>
              <ul style={{ margin: '6px 0 0 0', paddingLeft: 18, fontSize: 12.6, lineHeight: '18px' }}>
                {t.keyPoints.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// ZIP window: the real export's entries (sizes in bytes from the file, shown as Finder does).

const ZIP_ENTRIES: Array<[string, number]> = [
  ['study-guide.html', 92337],
  ['reviewer.pdf', 23515],
  ['notes.docx', 12224],
  ['study-data.json', 5508],
  ['flashcards.csv', 291],
  ['quiz.csv', 570],
  ['README.txt', 789],
  ['originals/page-1.jpg', 83370],
];
const fmt = (b: number) => (b < 1000 ? `${b} bytes` : `${Math.round(b / 1000)} KB`);

/** Rows measured on original frame 708 (1078 px units, scaled 0.6345). */
const ZipList: React.FC = () => {
  const s = 684 / 1078;
  return (
    <div style={{ position: 'absolute', inset: 0, background: '#FDFBFD', paddingTop: 9 * s }}>
      {ZIP_ENTRIES.map(([name, size], i) => (
        <div
          key={name}
          style={{
            height: 46.2 * s,
            display: 'flex',
            alignItems: 'center',
            background: i % 2 ? '#F2F0F3' : 'transparent',
            fontFamily: FONT,
            fontSize: 20.5 * s,
            color: '#1F1D20',
            padding: `0 ${24 * s}px 0 ${23 * s}px`,
          }}
        >
          <div
            style={{
              width: 16 * s,
              height: 16 * s,
              border: `${1.6 * s}px solid #B9B6BA`,
              borderRadius: 3 * s,
              boxSizing: 'border-box',
              marginRight: 18 * s,
              background: '#FFFFFF',
            }}
          />
          <div style={{ flex: 1 }}>{name}</div>
          <div style={{ color: '#8C898D', fontSize: 18 * s }}>{fmt(size)}</div>
        </div>
      ))}
    </div>
  );
};
