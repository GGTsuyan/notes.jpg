import { LIMITS } from '@notes-jpg/shared';
import { FileText, Image as ImageIcon, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { DropZone } from '../components/DropZone';
import { ErrorList } from '../components/ErrorList';
import { ProcessingPanel } from '../components/ProcessingPanel';
import { TypeNotes } from '../components/TypeNotes';
import { ICON_STROKE, iconButton, primaryButton, textLink } from '../components/ui';
import { splitExports } from '../lib/exportFiles';
import type { TypedPage } from '../lib/api';
import { fileSignature, formatBytes, typedPages, type UploadItem } from '../lib/files';
import { useSerialAdd } from '../lib/useSerialAdd';
import {
  FILE_INPUT_ACCEPT,
  summarizeAdded,
  validateFilesAsync,
  type AcceptedFile,
} from '../lib/validation';
import { useSession } from '../state/context';

/**
 * "Add pages" (Phase 8): new photos/PDFs for an existing set of notes. Only these files are
 * sent to /api/process (one AI request); the result is merged into the current study data, so
 * every existing page and edit stays as it is. Original pages are never read again.
 */
export function AddPagesPage() {
  const { state, limits, addPages, cancelProcessing, dismissError, restoring } = useSession();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<AcceptedFile[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  /** Set once "Read" is pressed, so an error left over from another screen isn't shown here. */
  const [attempted, setAttempted] = useState(false);
  /** Visible line after files are picked: added / skipped / not added. */
  const [addedNote, setAddedNote] = useState('');
  /** The typing screen's pages (with object URLs) while it is open, and what was typed. */
  const [typing, setTyping] = useState<UploadItem[] | null>(null);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const typingUrls = useRef<string[]>([]);
  const closeTyping = useCallback(() => {
    for (const url of typingUrls.current) URL.revokeObjectURL(url);
    typingUrls.current = [];
    setTyping(null);
  }, []);
  useEffect(
    () => () => {
      for (const url of typingUrls.current) URL.revokeObjectURL(url);
    },
    [],
  );
  const setTypingPageCount = useCallback(
    (id: string, pageCount: number) =>
      setTyping(
        (prev) => prev?.map((item) => (item.id === id ? { ...item, pageCount } : item)) ?? null,
      ),
    [],
  );
  const moreRef = useRef<HTMLInputElement>(null);
  /** Guards against a second request (double click) while one runs. */
  const runningRef = useRef(false);
  const cancelledRef = useRef(false);
  const data = state.studyData;
  const queueAdd = useSerialAdd(selected.map((s) => s.file));

  if (!data) return restoring ? null : <Navigate to="/" replace />;

  const busy = state.status === 'uploading' || state.status === 'processing';
  const pagesLeft = LIMITS.maxPages - data.pages.length;

  const add = (incoming: File[]) =>
    queueAdd(async (existing) => {
      const { exports, pages } = await splitExports(incoming);
      // Pages already in these notes are skipped (same name, size and date, or the same content):
      // only new pages are read.
      const result = await validateFilesAsync(pages, existing, limits, {
        known: [...state.files, ...state.keptOriginals].map((f) => f.file),
        knownMessage: (name) => `${name} is already in these notes, so it was skipped.`,
      });
      setSelected((prev) => [...prev, ...result.accepted]);
      setAddedNote(summarizeAdded({ ...result, rejected: result.rejected + exports.length }));
      setErrors([
        ...exports.map(
          (f) =>
            `${f.name} is a notes.jpg file, not a page to read. Open it from the home page instead.`,
        ),
        ...result.errors,
      ]);
      return result.accepted.map((a) => a.file);
    });

  const remove = (index: number) => setSelected((prev) => prev.filter((_, i) => i !== index));

  const run = async (texts?: TypedPage[]) => {
    if (runningRef.current) return;
    if (selected.length > pagesLeft) {
      setErrors([
        `These notes already have ${data.pages.length} pages. You can add ${pagesLeft} more (the limit is ${LIMITS.maxPages}).`,
      ]);
      return;
    }
    setErrors([]);
    setAddedNote('');
    setAttempted(true);
    runningRef.current = true;
    cancelledRef.current = false;
    try {
      const report = await addPages(
        selected.map((s) => s.file),
        texts,
      );
      if (report) navigate('/review', { state: { added: report } });
      // A cancel while the answer is read can surface as an error: go back to the list instead.
      else if (cancelledRef.current) dismissError();
    } finally {
      runningRef.current = false;
    }
  };

  const cancel = () => {
    cancelledRef.current = true;
    cancelProcessing();
  };

  /** Same id for the same file, so typed text survives going back to the list. */
  const openTyping = () => {
    const items = selected.map((s) => {
      const url = URL.createObjectURL(s.file);
      typingUrls.current.push(url);
      return { id: fileSignature(s.file), file: s.file, kind: s.kind, url };
    });
    if (busy) cancel();
    dismissError();
    setTyping(items);
  };

  if (typing) {
    return (
      <TypeNotes
        items={typing}
        texts={typed}
        onText={(id, text) => setTyped((prev) => ({ ...prev, [id]: text }))}
        onPageCount={setTypingPageCount}
        busy={busy}
        error={state.error}
        onBack={() => {
          dismissError();
          closeTyping();
        }}
        onSubmit={() => void run(typedPages(typing, typed))}
      />
    );
  }

  return (
    <section className="mx-auto w-full max-w-2xl pt-4 pb-20 sm:pt-8">
      <h1 className="text-title font-semibold">Add pages</h1>
      <p className="mt-2 max-w-prose text-ui text-pretty text-ink-muted">
        Only the new pages are read. They’re added to “{data.title.trim() || 'Untitled notes'}” —
        your existing pages and edits stay as they are.
      </p>
      {pagesLeft > 0 ? (
        <p className="mt-1 text-small text-ink-subtle" data-testid="pages-left">
          These notes have <span className="font-mono">{data.pages.length}</span> of{' '}
          <span className="font-mono">{LIMITS.maxPages}</span> pages, so you can add up to{' '}
          <span className="font-mono">{pagesLeft}</span> more.
        </p>
      ) : null}

      {pagesLeft <= 0 ? (
        <p role="alert" className="notice notice-error mt-8 text-ui text-ink">
          These notes already have the maximum of {LIMITS.maxPages} pages, so no more can be added.
        </p>
      ) : selected.length === 0 ? (
        <div className="mt-8">
          <DropZone onFiles={(files) => void add(files)} limits={limits} />
        </div>
      ) : (
        <>
          <ul aria-label="New pages" className="panel mt-8 divide-y divide-line px-4">
            {selected.map((s, i) => (
              <li key={`${s.file.name}-${i}`} className="flex items-center gap-3 py-1.5">
                {s.kind === 'pdf' ? (
                  <FileText size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
                ) : (
                  <ImageIcon size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate text-ui text-ink">{s.file.name}</span>
                <span className="text-small text-ink-subtle">{formatBytes(s.file.size)}</span>
                <button
                  type="button"
                  className={iconButton}
                  aria-label={`Remove ${s.file.name}`}
                  title="Remove"
                  disabled={busy}
                  onClick={() => remove(i)}
                >
                  <X size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className={`${textLink} mt-2`}
            disabled={busy}
            onClick={() => moreRef.current?.click()}
          >
            Add more files
          </button>
          <input
            ref={moreRef}
            type="file"
            multiple
            accept={FILE_INPUT_ACCEPT}
            aria-label="Add more pages"
            tabIndex={-1}
            className="sr-only"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (files.length > 0) void add(files);
            }}
          />
        </>
      )}

      <p
        data-testid="added-note"
        aria-live="polite"
        className="mt-5 text-small text-ink-muted empty:hidden"
      >
        {addedNote}
      </p>
      <ErrorList errors={errors} className={addedNote ? 'mt-2' : 'mt-5'} />

      <div className="mt-10">
        {state.status === 'uploading' ||
        state.status === 'processing' ||
        (state.status === 'error' && attempted) ? (
          <ProcessingPanel
            status={state.status}
            wait={state.wait}
            error={state.error}
            fileCount={selected.length}
            onCancel={cancel}
            onRetry={() => void run()}
            onDismiss={dismissError}
            onType={openTyping}
          />
        ) : (
          <div className="flex flex-col-reverse gap-3 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
            <Link to="/review" className={textLink}>
              Back to review
            </Link>
            {selected.length > 0 ? (
              <button type="button" className={primaryButton} onClick={() => void run()}>
                Read {selected.length} new {selected.length === 1 ? 'file' : 'files'}
              </button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
