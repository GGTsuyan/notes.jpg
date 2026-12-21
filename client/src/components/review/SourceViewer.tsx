import { ImageOff, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { releasePdfDocuments, renderPdfPage } from '../../lib/pdf';
import type { OriginalMatch } from '../../lib/sourcePages';
import { ICON_STROKE, iconButton } from '../ui';

/** Image widths for each zoom step; "fit" is the first. Pan with native scrolling. */
const ZOOM_CLASSES = ['w-full', 'w-[150%]', 'w-[200%]', 'w-[300%]'] as const;
const ZOOM_LABELS = ['Fit', '150%', '200%', '300%'] as const;
/** Rendered PDF pages kept as object URLs (the rest are revoked). */
const MAX_RENDERS = 8;

type Render = { url: string } | { failed: true };

const keyOf = (match: OriginalMatch) => `${match.item.id}#${match.pageNumber}`;

/**
 * Whether a rendered PDF can be trusted as this page: "x.pdf" must have one page, and
 * "x.pdf (page 3)" must come from a PDF with at least 3 pages (more than one).
 */
function fitsMatch(match: OriginalMatch, pageCount: number) {
  return match.multiPage ? pageCount > 1 && pageCount >= match.pageNumber : pageCount === 1;
}

/** Renders PDF pages one at a time, cached; cancelled and revoked on unmount. */
function usePdfPages(match: OriginalMatch | null, next: OriginalMatch | null) {
  const [renders, setRenders] = useState<Record<string, Render>>({});
  const ordered = useRef<string[]>([]);
  const all = useRef(renders);
  useEffect(() => {
    all.current = renders;
  }, [renders]);

  const current = match?.item.kind === 'pdf' ? match : null;
  const ahead = next?.item.kind === 'pdf' ? next : null;
  const currentKey = current ? keyOf(current) : null;
  const aheadKey = ahead ? keyOf(ahead) : null;
  const currentReady = currentKey !== null && renders[currentKey] !== undefined;
  // Match objects are rebuilt on every edit; the render effect follows their keys only.
  const latest = useRef({ current, ahead });
  useEffect(() => {
    latest.current = { current, ahead };
  }, [current, ahead]);

  useEffect(() => {
    // The current page first; once it's there, quietly prepare the next one.
    const { current, ahead } = latest.current;
    const target = !current ? null : !currentReady ? current : ahead;
    if (!target) return;
    const key = keyOf(target);
    if (all.current[key]) return;
    const controller = new AbortController();
    renderPdfPage(target.item.file, target.pageNumber, { signal: controller.signal })
      .then(({ url, pageCount }) => {
        if (controller.signal.aborted) {
          URL.revokeObjectURL(url);
          return;
        }
        if (!fitsMatch(target, pageCount)) {
          URL.revokeObjectURL(url);
          setRenders((r) => ({ ...r, [key]: { failed: true } }));
          return;
        }
        ordered.current = [...ordered.current.filter((k) => k !== key), key];
        const evicted = ordered.current.slice(0, -MAX_RENDERS);
        ordered.current = ordered.current.slice(-MAX_RENDERS);
        for (const k of evicted) {
          const old = all.current[k];
          if (old && 'url' in old) URL.revokeObjectURL(old.url);
        }
        setRenders((r) => {
          const out = { ...r, [key]: { url } };
          for (const k of evicted) delete out[k];
          return out;
        });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError'))
          return;
        setRenders((r) => ({ ...r, [key]: { failed: true } }));
      });
    return () => controller.abort();
  }, [currentKey, aheadKey, currentReady]);

  useEffect(
    () => () => {
      for (const r of Object.values(all.current)) if ('url' in r) URL.revokeObjectURL(r.url);
      releasePdfDocuments();
    },
    [],
  );

  return currentKey ? (renders[currentKey] ?? null) : null;
}

export interface SourceViewerProps {
  /** The original of the page on screen, or null when there is none in this session. */
  match: OriginalMatch | null;
  /** The next page's original (a PDF page is prepared ahead). */
  next?: OriginalMatch | null;
  /** e.g. "page 2", used in accessible names. */
  pageLabel: string;
}

/** The original photo or PDF page, with simple zoom. */
export function SourceViewer({ match, next = null, pageLabel }: SourceViewerProps) {
  const [zoom, setZoom] = useState(0);
  const [brokenImage, setBrokenImage] = useState<string | null>(null);
  const pdf = usePdfPages(match, next);
  const scroller = useRef<HTMLDivElement>(null);

  const matchKey = match ? keyOf(match) : null;
  // A new page starts at its top-left corner.
  useEffect(() => {
    scroller.current?.scrollTo?.({ top: 0, left: 0 });
  }, [matchKey]);

  let src: string | null = null;
  let loading = false;
  if (match?.item.kind === 'image') {
    src = brokenImage === match.item.url ? null : match.item.url;
  } else if (match) {
    if (pdf === null) loading = true;
    else if ('url' in pdf) src = pdf.url;
  }

  if (!src && !loading) {
    return (
      <div className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong bg-sunken px-6 py-10 text-center">
        <ImageOff size={20} strokeWidth={ICON_STROKE} aria-hidden="true" className="text-faint" />
        <p className="text-small text-ink-muted">Original photo not available in this session</p>
        <p className="max-w-xs text-micro text-ink-subtle">
          You can still check and correct the text.
        </p>
      </div>
    );
  }

  const zoomButton = (
    label: string,
    onClick: () => void,
    disabled: boolean,
    icon: typeof ZoomIn,
  ) => {
    const Icon = icon;
    return (
      <button
        type="button"
        className={iconButton}
        aria-label={label}
        title={label}
        disabled={disabled}
        onClick={onClick}
      >
        <Icon size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
      </button>
    );
  };

  return (
    <figure className="min-w-0">
      <div
        ref={scroller}
        data-pan
        tabIndex={loading ? undefined : 0}
        role={loading ? undefined : 'region'}
        aria-label={loading ? undefined : `Original of ${pageLabel}, scroll to move around`}
        className="relative max-h-[70vh] overflow-auto rounded-lg border border-line bg-surface lg:max-h-[calc(100vh-10rem)]"
      >
        {loading ? (
          <div className="flex min-h-64 items-center justify-center px-6 py-10">
            <p role="status" className="text-small text-ink-subtle">
              Opening the original…
            </p>
          </div>
        ) : (
          <img
            src={src!}
            alt={`Original of ${pageLabel}`}
            className={`block h-auto max-w-none ${ZOOM_CLASSES[zoom]}`}
            draggable={false}
            onError={() => {
              if (match?.item.kind === 'image') setBrokenImage(match.item.url);
            }}
          />
        )}
      </div>
      <figcaption className="mt-1 flex items-center justify-end gap-1">
        <span className="meta mr-auto font-mono" aria-live="polite">
          {ZOOM_LABELS[zoom]}
        </span>
        {zoomButton('Zoom out', () => setZoom((z) => Math.max(0, z - 1)), zoom === 0, ZoomOut)}
        {zoomButton(
          'Zoom in',
          () => setZoom((z) => Math.min(ZOOM_CLASSES.length - 1, z + 1)),
          zoom === ZOOM_CLASSES.length - 1,
          ZoomIn,
        )}
        {zoomButton('Fit to width', () => setZoom(0), zoom === 0, Maximize2)}
      </figcaption>
    </figure>
  );
}
