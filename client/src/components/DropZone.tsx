import { Upload } from 'lucide-react';
import { useId, useRef } from 'react';
import { formatBytes } from '../lib/files';
import { FILE_INPUT_ACCEPT, maxInputBytes, type UploadLimits } from '../lib/validation';
import { ICON_STROKE, primaryButton } from './ui';
import { useFileDrop } from './useFileDrop';

interface DropZoneProps {
  onFiles: (files: File[]) => void;
  limits: UploadLimits;
}

/**
 * Large upload area: drop files anywhere inside it, or use the "Choose files" button
 * (keyboard: Tab to the button, Enter/Space opens the picker). Clicking the empty area also opens it.
 */
export function DropZone({ onFiles, limits }: DropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const { isOver, handlers } = useFileDrop(onFiles);

  const openPicker = () => inputRef.current?.click();

  return (
    <div
      {...handlers}
      onClick={openPicker}
      data-dragging={isOver || undefined}
      className={`group flex w-full cursor-pointer flex-col items-center rounded-lg border border-dashed px-6 py-10 text-center transition-colors duration-150 sm:py-14 ${
        isOver
          ? 'border-ink bg-sunken'
          : 'border-line-strong bg-surface hover:border-ink-subtle hover:bg-surface'
      }`}
    >
      <span
        aria-hidden="true"
        className={`inline-flex size-11 items-center justify-center rounded-md transition-colors duration-150 ${
          isOver ? 'bg-ink text-paper' : 'bg-sunken text-ink-muted group-hover:text-ink'
        }`}
      >
        <Upload size={20} strokeWidth={ICON_STROKE} />
      </span>
      <p className="mt-4 text-heading font-medium text-ink">
        {isOver ? 'Drop to add your notes' : 'Drag photos or PDFs of your notes here'}
      </p>
      <p className="mt-1 text-small text-ink-subtle">or</p>
      <button
        type="button"
        className={`${primaryButton} mt-3`}
        aria-describedby={hintId}
        onClick={(e) => {
          e.stopPropagation();
          openPicker();
        }}
      >
        Choose files
      </button>
      <p id={hintId} className="mt-5 text-small text-ink-subtle">
        JPG, PNG or PDF · up to {limits.maxFiles} files · photos up to{' '}
        {formatBytes(maxInputBytes('image', limits))}, PDFs {formatBytes(limits.maxFileBytes)}
      </p>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={FILE_INPUT_ACCEPT}
        aria-label="Upload notes"
        tabIndex={-1}
        className="sr-only"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </div>
  );
}
