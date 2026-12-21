import React from 'react';
import { Img, staticFile } from 'remotion';
import { FONT } from '../../theme';
import { ICON, ICON_CENTER } from '../geometry';
import type { FileKind, IconState } from '../originalTimeline';

const BADGE: Record<Exclude<FileKind, 'jpg'>, { label: string; color: string }> = {
  pdf: { label: 'PDF', color: '#EE5A3F' },
  html: { label: 'HTML', color: '#1F63D8' },
  docx: { label: 'DOCX', color: '#1D4FA8' },
  zip: { label: 'ZIP', color: '#6E6C70' },
};

/**
 * A file as the original shows it, drawn at zoom 1 in design coordinates and zoomed around
 * ICON_CENTER: the handwritten photo (jpg) or a document page with its extension badge, on the
 * light grey tile when selected, with the name under it as plain text, the blue selection pill,
 * or the rename field (extension highlighted, or caret while typing).
 */
export const IconView: React.FC<{ state: IconState }> = ({ state }) => {
  const { kind, zoom, opacity, blur } = state;
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        transformOrigin: `${ICON_CENTER.x}px ${ICON_CENTER.y}px`,
        scale: String(zoom),
        opacity,
        filter: blur ? `blur(${blur}px)` : undefined,
      }}
    >
      {state.backing ? (
        <div
          style={{
            position: 'absolute',
            left: ICON.backing.left,
            top: ICON.backing.top,
            width: ICON.backing.size,
            height: ICON.backing.size,
            borderRadius: ICON.backing.radius,
            background: '#E6E3E6',
          }}
        />
      ) : null}
      {kind === 'jpg' ? <PhotoGlyph /> : <PageGlyph kind={kind} />}
      <Label state={state} />
    </div>
  );
};

const PhotoGlyph: React.FC = () => (
  <div
    style={{
      position: 'absolute',
      left: ICON.photo.left,
      top: ICON.photo.top,
      width: ICON.photo.width,
      height: ICON.photo.height,
      padding: ICON.photo.border,
      boxSizing: 'border-box',
      background: '#FFFFFF',
      boxShadow: '0 1px 4px rgba(0,0,0,0.16)',
    }}
  >
    <Img
      src={staticFile('hq/notes-photo.jpg')}
      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
    />
  </div>
);

const PageGlyph: React.FC<{ kind: Exclude<FileKind, 'jpg'> }> = ({ kind }) => {
  const { left, top, width, height } = ICON.page;
  const k = width / 196; // units of the original's 196 px-wide page (1078 px frame)
  const fold = 27 * (width / 124);
  const line = (x: number, y: number, w: number, h: number, c: string) => (
    <div
      key={`${x}-${y}-${w}-${c}`}
      style={{ position: 'absolute', left: x * k, top: y * k, width: w * k, height: h * k, background: c, borderRadius: (h * k) / 2 }}
    />
  );
  const heading = kind === 'pdf' ? '#2F5FC4' : kind === 'html' ? '#2F6BE0' : '#2A56B0';
  const grey = '#C9C7CC';
  const sections = [
    [65, [142, 124, 138]],
    [109, [133, 116, 143, 100]],
    [161, [141, 119, 131]],
  ] as const;
  return (
    <div style={{ position: 'absolute', left, top, width, height }}>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: '#FAFAFB',
          clipPath: `polygon(0 0, ${width - fold}px 0, 100% ${fold}px, 100% 100%, 0 100%)`,
          boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          right: 0,
          top: 0,
          width: fold,
          height: fold,
          background: '#E2E0E4',
          clipPath: 'polygon(0 0, 100% 100%, 0 100%)',
        }}
      />
      {kind === 'zip' ? (
        <>
          {Array.from({ length: 8 }, (_, i) => line(i % 2 ? 98 : 88, 8 + i * 14, 10, 6, '#4A484C'))}
          <div
            style={{
              position: 'absolute',
              left: 88 * k,
              top: 128 * k,
              width: 18 * k,
              height: 26 * k,
              border: `${3 * k}px solid #4A484C`,
              borderRadius: 3 * k,
              boxSizing: 'border-box',
            }}
          />
        </>
      ) : (
        <>
          {kind === 'pdf' ? (
            <div style={{ position: 'absolute', left: 16 * k, top: 16 * k, width: 134 * k, height: 35 * k, background: '#151416', borderRadius: 2 * k }}>
              {line(7, 8, 70, 4, '#FFFFFF')}
              {line(7, 20, 43, 3, '#8E8C90')}
            </div>
          ) : kind === 'html' ? (
            <>
              {line(19, 22, 40, 3, '#B9B7BC')}
              {line(19, 32, 105, 6, '#1E1C20')}
              {line(19, 46, 78, 3, '#B9B7BC')}
              {line(19, 66, 150, 1.4, '#DDDBDF')}
              <div style={{ position: 'absolute', left: 19 * k, top: 79 * k, width: 150 * k, height: 72 * k, background: '#E1EAFB', border: `${1 * k}px solid #CFDDF6`, borderRadius: 4 * k, boxSizing: 'border-box' }}>
                {line(10, 14, 108, 4, '#3F7BE6')}
                {line(10, 26, 125, 3, '#7FA5EC')}
                {line(10, 38, 98, 3, '#7FA5EC')}
              </div>
              {line(100, 172, 50, 3, '#C9C7CC')}
              {line(100, 182, 42, 3, '#C9C7CC')}
            </>
          ) : (
            <>
              {line(19, 20, 80, 5, '#2B292C')}
              {line(19, 32, 50, 3, '#9C9A9E')}
            </>
          )}
          {sections.map(([y, widths]) =>
            kind === 'html'
              ? null
              : [line(19, y, 35, 3, heading), ...widths.map((w, i) => line(19, y + 10 + i * 9.5, w, 3, grey))],
          )}
        </>
      )}
      <div
        style={{
          position: 'absolute',
          left: -15 * k,
          top: 165 * k,
          height: 55 * k,
          padding: `0 ${12.5 * k}px`,
          borderRadius: 8 * k,
          background: BADGE[kind].color,
          color: '#fff',
          fontFamily: FONT,
          fontWeight: 700,
          fontSize: 31 * k,
          display: 'flex',
          alignItems: 'center',
          boxShadow: '0 1px 2px rgba(0,0,0,0.15)',
        }}
      >
        {BADGE[kind].label}
      </div>
    </div>
  );
};

const Label: React.FC<{ state: IconState }> = ({ state }) => {
  const { label, mode } = state;
  if (mode === 'plain') {
    return (
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: ICON.plainLabel.top,
          textAlign: 'center',
          fontFamily: FONT,
          fontSize: ICON.plainLabel.fontSize,
          fontWeight: 400,
          color: '#1E1C1E',
          lineHeight: 1.2,
        }}
      >
        {label}
        {state.sizeOpacity ? (
          <div
            style={{
              marginTop: 2.5,
              fontSize: ICON.size.fontSize,
              color: '#8E8B8E',
              opacity: state.sizeOpacity,
            }}
          >
            1.1 MB
          </div>
        ) : null}
      </div>
    );
  }
  const edit = mode === 'edit';
  const dot = label.lastIndexOf('.');
  const base = label.slice(0, dot + 1);
  const ext = label.slice(dot + 1);
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: ICON.pill.top, display: 'flex', justifyContent: 'center' }}>
      <div
        style={{
          height: ICON.pill.height,
          padding: `0 ${ICON.pill.padX}px`,
          borderRadius: ICON.pill.radius,
          boxSizing: 'border-box',
          background: edit ? '#FFFFFF' : '#1F63E0',
          border: edit ? '2.1px solid #2F6EE0' : 'none',
          color: edit ? '#1E1C1E' : '#FFFFFF',
          fontFamily: FONT,
          fontWeight: 500,
          fontSize: ICON.pill.fontSize,
          display: 'flex',
          alignItems: 'center',
          whiteSpace: 'pre',
        }}
      >
        <span>{edit ? base : label}</span>
        {edit ? (
          state.selectExt ? (
            <span style={{ background: '#B6D5FD', borderRadius: 2 }}>{ext}</span>
          ) : (
            <>
              <span>{ext}</span>
              <span style={{ display: 'inline-block', width: 1.3, height: ICON.pill.fontSize * 1.05, background: '#1E1C1E', marginLeft: 0.8 }} />
            </>
          )
        ) : null}
      </div>
    </div>
  );
};
