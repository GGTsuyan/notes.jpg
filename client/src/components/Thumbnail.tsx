import { FileText } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UploadItem } from '../lib/files';
import { renderPdfThumbnail } from '../lib/pdf';
import { ICON_STROKE } from './ui';

interface ThumbnailProps {
  item: UploadItem;
  alt: string;
  onPageCount?: (id: string, pageCount: number) => void;
  /** Width (CSS px) a PDF's first page is drawn at; larger for the zoomed view. */
  pdfWidth?: number;
}

export function Thumbnail({ item, alt, onPageCount, pdfWidth }: ThumbnailProps) {
  if (item.kind === 'image') {
    return (
      <img
        src={item.url}
        alt={alt}
        draggable={false}
        className="h-full w-full object-contain"
        decoding="async"
      />
    );
  }
  return <PdfThumbnail item={item} alt={alt} onPageCount={onPageCount} pdfWidth={pdfWidth} />;
}

type PdfState = { status: 'loading' } | { status: 'ready'; url: string } | { status: 'error' };

function PdfThumbnail({ item, alt, onPageCount, pdfWidth }: ThumbnailProps) {
  const [pdf, setPdf] = useState<PdfState>({ status: 'loading' });
  const { file, id } = item;

  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    renderPdfThumbnail(file, pdfWidth)
      .then((thumb) => {
        url = thumb.url;
        if (cancelled) {
          URL.revokeObjectURL(thumb.url);
          return;
        }
        setPdf({ status: 'ready', url: thumb.url });
        onPageCount?.(id, thumb.pageCount);
      })
      .catch(() => {
        if (!cancelled) setPdf({ status: 'error' });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, id, onPageCount, pdfWidth]);

  if (pdf.status === 'ready') {
    return (
      <img src={pdf.url} alt={alt} draggable={false} className="h-full w-full object-contain" />
    );
  }
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-ink-subtle">
      <FileText size={22} strokeWidth={ICON_STROKE} aria-hidden="true" />
      <span className="text-micro">
        {pdf.status === 'loading' ? 'Rendering preview…' : 'Preview unavailable'}
      </span>
    </div>
  );
}
