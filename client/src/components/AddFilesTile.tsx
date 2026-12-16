import { Plus } from 'lucide-react';
import { useRef } from 'react';
import { FILE_INPUT_ACCEPT } from '../lib/validation';
import { ICON_STROKE } from './ui';
import { useFileDrop } from './useFileDrop';

/** Grid tile to add more files: click / Enter / Space opens the picker, or drop files on it. */
export function AddFilesTile({
  onFiles,
  disabled,
  remaining,
}: {
  onFiles: (files: File[]) => void;
  disabled: boolean;
  remaining: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { isOver, handlers } = useFileDrop(onFiles, disabled);
  const full = remaining <= 0;

  return (
    <li className="flex min-w-0 flex-col" {...handlers}>
      <button
        type="button"
        disabled={disabled || full}
        onClick={() => inputRef.current?.click()}
        className={`flex h-28 w-full flex-col sm:h-auto sm:aspect-[3/4] items-center justify-center gap-2 rounded-[4px] border border-dashed text-[13px] transition-colors duration-150 disabled:cursor-not-allowed ${
          isOver
            ? 'border-ink bg-black/[0.025] text-ink'
            : 'border-[#d6d5d0] text-ink-muted enabled:hover:border-[#bdbcb6] enabled:hover:text-ink disabled:text-ink-subtle'
        }`}
      >
        <Plus size={20} strokeWidth={ICON_STROKE} aria-hidden="true" />
        <span>{full ? 'File limit reached' : 'Add files'}</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={FILE_INPUT_ACCEPT}
        aria-label="Add more files"
        tabIndex={-1}
        className="sr-only"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </li>
  );
}
