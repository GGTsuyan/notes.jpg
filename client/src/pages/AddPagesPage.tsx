import { LIMITS } from '@notes-jpg/shared';
import { FileText, Image as ImageIcon, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { DropZone } from '../components/DropZone';
import { ErrorList } from '../components/ErrorList';
import { ProcessingPanel } from '../components/ProcessingPanel';
import { ICON_STROKE, iconButton, primaryButton, textLink } from '../components/ui';
import { splitExports } from '../lib/exportFiles';
import { formatBytes } from '../lib/files';
import { FILE_INPUT_ACCEPT, validateFiles, type AcceptedFile } from '../lib/validation';
import { useSession } from '../state/context';

/**
 * "Add pages" (Phase 8): new photos/PDFs for an existing set of notes. Only these files are
 * sent to /api/process (one AI request); the result is merged into the current study data, so
 * every existing page and edit stays as it is. Original pages are never read again.
 */
export function AddPagesPage() {
  const { state, limits, addPages, cancelProcessing, dismissError } = useSession();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<AcceptedFile[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  /** Set once "Read" is pressed, so an error left over from another screen isn't shown here. */
  const [attempted, setAttempted] = useState(false);
  const moreRef = useRef<HTMLInputElement>(null);
  const data = state.studyData;

  if (!data) return <Navigate to="/" replace />;

  const busy = state.status === 'uploading' || state.status === 'processing';
  const pagesLeft = LIMITS.maxPages - data.pages.length;

  const add = async (incoming: File[]) => {
    const { exports, pages } = await splitExports(incoming);
    const { accepted, errors: problems } = validateFiles(
      pages,
      selected.map((s) => s.file),
      limits,
    );
    setSelected((prev) => [...prev, ...accepted]);
    setErrors([
      ...exports.map(
        (f) =>
          `${f.name} is a notes.jpg file, not a page to read. Open it from the home page instead.`,
      ),
      ...problems,
    ]);
  };

  const remove = (index: number) => setSelected((prev) => prev.filter((_, i) => i !== index));

  const run = async () => {
    if (selected.length > pagesLeft) {
      setErrors([
        `These notes already have ${data.pages.length} pages. You can add ${pagesLeft} more (the limit is ${LIMITS.maxPages}).`,
      ]);
      return;
    }
    setErrors([]);
    setAttempted(true);
    const report = await addPages(selected.map((s) => s.file));
    if (report) navigate('/review', { state: { added: report } });
  };

  return (
    <section className="mx-auto w-full max-w-2xl pt-4 pb-16 sm:pt-8">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Add pages</h1>
      <p className="mt-2 text-[15px] text-pretty text-ink-muted">
        Only the new pages are read. They’re added to “{data.title.trim() || 'Untitled notes'}” —
        your existing pages and edits stay as they are.
      </p>

      {pagesLeft <= 0 ? (
        <p role="alert" className="mt-8 text-[14px] text-[#9a3412]">
          These notes already have the maximum of {LIMITS.maxPages} pages, so no more can be added.
        </p>
      ) : selected.length === 0 ? (
        <div className="mt-8">
          <DropZone onFiles={(files) => void add(files)} limits={limits} />
        </div>
      ) : (
        <>
          <ul aria-label="New pages" className="mt-8 divide-y divide-line border-y border-line">
            {selected.map((s, i) => (
              <li key={`${s.file.name}-${i}`} className="flex items-center gap-3 py-2.5">
                {s.kind === 'pdf' ? (
                  <FileText size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
                ) : (
                  <ImageIcon size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate text-[14px] text-ink">{s.file.name}</span>
                <span className="text-[13px] text-ink-subtle">{formatBytes(s.file.size)}</span>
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
            className={`${textLink} mt-3`}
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

      <ErrorList errors={errors} className="mt-5" />

      <div className="mt-10">
        {state.status === 'uploading' ||
        state.status === 'processing' ||
        (state.status === 'error' && attempted) ? (
          <ProcessingPanel
            status={state.status}
            error={state.error}
            fileCount={selected.length}
            onCancel={cancelProcessing}
            onRetry={() => void run()}
            onDismiss={dismissError}
          />
        ) : (
          <div className="flex flex-col-reverse gap-4 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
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
