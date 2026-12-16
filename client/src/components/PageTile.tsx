import { ArrowLeft, ArrowRight, GripVertical, X } from 'lucide-react';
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
  onPageCount: (id: string, pageCount: number) => void;
  onDragStart: (id: string) => void;
  onDragOverTile: (index: number) => void;
  onDropOnTile: (index: number) => void;
  onDragEnd: () => void;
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
  onPageCount,
  onDragStart,
  onDragOverTile,
  onDropOnTile,
  onDragEnd,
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
      draggable={!disabled}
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
      className={`group flex min-w-0 flex-col transition-opacity duration-150 ${
        isDragging ? 'opacity-40' : ''
      } ${disabled ? '' : 'cursor-grab active:cursor-grabbing'}`}
    >
      <div
        className={`relative aspect-[3/4] overflow-hidden rounded-md border bg-surface transition-colors duration-150 ${
          isDropTarget ? 'border-ink' : 'border-line group-hover:border-line-strong'
        }`}
      >
        <Thumbnail item={item} alt={`Preview of ${name}`} onPageCount={onPageCount} />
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
          disabled={disabled || index === 0}
          aria-label={`Move ${name} earlier`}
          title="Move earlier"
        >
          <ArrowLeft size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={iconButton}
          onClick={() => onMove(item.id, index + 1)}
          disabled={disabled || index === total - 1}
          aria-label={`Move ${name} later`}
          title="Move later"
        >
          <ArrowRight size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`${iconButton} ml-auto`}
          onClick={() => onRemove(item.id)}
          disabled={disabled}
          aria-label={`Remove ${name}`}
          title="Remove"
        >
          <X size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}
