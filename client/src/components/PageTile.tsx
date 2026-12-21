import {
  ArrowLeft,
  ArrowRight,
  GripVertical,
  LoaderCircle,
  Maximize2,
  RotateCw,
  X,
} from 'lucide-react';
import type { DragEvent } from 'react';
import { extensionOf, formatBytes, type UploadItem } from '../lib/files';
import { Thumbnail } from './Thumbnail';
import { ICON_STROKE, iconButton } from './ui';

interface PageTileProps {
  item: UploadItem;
  index: number;
  total: number;
  disabled: boolean;
  isDragging: boolean;
  isDropTarget: boolean;
  onMove: (id: string, toIndex: number) => void;
  onRemove: (id: string) => void;
  /** Turns a photo 90° clockwise (not offered for PDFs). */
  onRotate: (id: string) => void;
  /** This page is being rotated right now. */
  rotating: boolean;
  onPageCount: (id: string, pageCount: number) => void;
  onDragStart: (id: string) => void;
  onDragOverTile: (index: number) => void;
  onDropOnTile: (index: number) => void;
  onDragEnd: () => void;
  /** Opens the larger view; the tile's view button is passed so focus can return to it. */
  onZoom: (id: string, trigger: HTMLButtonElement) => void;
  /** "Select" mode: the thumbnail toggles a checkbox instead of opening the larger view. */
  selectMode: boolean;
  selected: boolean;
  onToggleSelect: (id: string) => void;
}

const isInternalDrag = (e: DragEvent) =>
  Array.from(e.dataTransfer?.types ?? []).includes('application/x-notesjpg-page');

export function PageTile({
  item,
  index,
  total,
  disabled,
  isDragging,
  isDropTarget,
  onMove,
  onRemove,
  onRotate,
  rotating,
  onPageCount,
  onDragStart,
  onDragOverTile,
  onDropOnTile,
  onDragEnd,
  onZoom,
  selectMode,
  selected,
  onToggleSelect,
}: PageTileProps) {
  const name = item.file.name;
  const position = index + 1;
  const ext = extensionOf(name).toUpperCase().replace('JPEG', 'JPG') || 'FILE';
  const meta =
    item.kind === 'pdf'
      ? item.pageCount === undefined
        ? `PDF · ${formatBytes(item.file.size)}`
        : `PDF · ${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'}`
      : `${ext} · ${formatBytes(item.file.size)}`;

  return (
    <li
      draggable={!disabled && !selectMode}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-notesjpg-page', item.id);
        e.dataTransfer.setData('text/plain', name);
        onDragStart(item.id);
      }}
      onDragOver={(e) => {
        if (!isInternalDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        onDragOverTile(index);
      }}
      onDrop={(e) => {
        if (!isInternalDrag(e)) return;
        e.preventDefault();
        onDropOnTile(index);
      }}
      onDragEnd={onDragEnd}
      aria-label={`Page ${position} of ${total}: ${name}`}
      aria-busy={rotating || undefined}
      data-zoom-for={item.id}
      className={`group flex min-w-0 flex-col transition-opacity duration-150 ${
        isDragging ? 'opacity-40' : ''
      } ${disabled || selectMode ? '' : 'cursor-grab active:cursor-grabbing'}`}
    >
      <div
        className={`relative aspect-[3/4] overflow-hidden rounded-md border bg-surface transition-colors duration-150 ${
          isDropTarget || selected ? 'border-ink' : 'border-line group-hover:border-line-strong'
        }`}
      >
        <Thumbnail item={item} alt={`Preview of ${name}`} onPageCount={onPageCount} />
        {selectMode ? (
          <label
            className={`absolute inset-0 flex cursor-pointer items-start justify-start p-2 ${
              selected ? 'bg-ink/10' : ''
            }`}
          >
            <input
              type="checkbox"
              checked={selected}
              disabled={disabled}
              onChange={() => onToggleSelect(item.id)}
              aria-label={`Select ${name}`}
              className="size-5 cursor-pointer accent-ink"
            />
          </label>
        ) : (
          <button
            type="button"
            draggable={false}
            onClick={(e) => onZoom(item.id, e.currentTarget)}
            aria-label={`View ${name} larger`}
            title="View larger"
            className="absolute inset-0 flex cursor-zoom-in items-end justify-end p-1.5 outline-offset-[-2px]"
          >
            <span
              aria-hidden="true"
              className="inline-flex size-7 items-center justify-center rounded-sm border border-line bg-surface text-ink-muted opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
            >
              <Maximize2 size={14} strokeWidth={ICON_STROKE} />
            </span>
          </button>
        )}
        {item.kind === 'image' && !selectMode ? (
          <button
            type="button"
            draggable={false}
            onClick={() => onRotate(item.id)}
            disabled={disabled}
            aria-label={`Rotate ${name} clockwise`}
            title="Rotate clockwise"
            className="absolute top-1.5 right-1.5 inline-flex size-8 items-center justify-center rounded-sm border border-line bg-surface text-ink-muted opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 hover:text-ink focus-visible:opacity-100 disabled:cursor-not-allowed disabled:text-faint pointer-coarse:size-10 pointer-coarse:opacity-100"
          >
            <RotateCw size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </button>
        ) : null}
        {rotating ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-paper/80 text-ink-muted">
            <LoaderCircle
              size={20}
              strokeWidth={ICON_STROKE}
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
            />
            <span className="text-micro">Rotating…</span>
          </div>
        ) : null}
      </div>
      <div className="mt-2.5 min-w-0">
        <p className="truncate text-small font-medium text-ink" title={name}>
          <span className="mr-1.5 text-ink-subtle tabular-nums">{position}</span>
          {name}
        </p>
        <p className="mt-0.5 font-mono text-micro text-ink-subtle">{meta}</p>
      </div>
      <div className="mt-1.5 -ml-2 flex items-center">
        <GripVertical
          size={16}
          strokeWidth={ICON_STROKE}
          aria-hidden="true"
          className="mx-2 hidden text-faint sm:block"
        />
        <button
          type="button"
          className={iconButton}
          onClick={() => onMove(item.id, index - 1)}
          disabled={disabled || selectMode || index === 0}
          aria-label={`Move ${name} earlier`}
          title="Move earlier"
        >
          <ArrowLeft size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={iconButton}
          onClick={() => onMove(item.id, index + 1)}
          disabled={disabled || selectMode || index === total - 1}
          aria-label={`Move ${name} later`}
          title="Move later"
        >
          <ArrowRight size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`${iconButton} ml-auto`}
          onClick={() => onRemove(item.id)}
          disabled={disabled || selectMode}
          aria-label={`Remove ${name}`}
          title="Remove"
        >
          <X size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}
