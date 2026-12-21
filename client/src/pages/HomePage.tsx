import { ArrowRight, FolderOpen, RotateCcw } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DropZone } from '../components/DropZone';
import { ErrorList } from '../components/ErrorList';
import { ICON_STROKE, smallGhostButton, smallSecondaryButton, textLink } from '../components/ui';
import { ApiError } from '../lib/api';
import { OPEN_FILE_ACCEPT, splitExports } from '../lib/exportFiles';
import { useSerialAdd } from '../lib/useSerialAdd';
import { validateFilesAsync } from '../lib/validation';
import { useSession, type ImportResult, type OpenOutcome } from '../state/context';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function HomePage() {
  const {
    state,
    limits,
    addFiles,
    openExport,
    readExport,
    applyImport,
    recovery,
    recoverPrevious,
    discardPrevious,
  } = useSession();
  const navigate = useNavigate();
  const [errors, setErrors] = useState<string[]>([]);
  const [opening, setOpening] = useState<string | null>(null);
  /** An export already read, waiting for "Replace" because it would replace the current draft. */
  const [preview, setPreview] = useState<{ file: File; result: ImportResult } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const openInputRef = useRef<HTMLInputElement>(null);
  const queueAdd = useSerialAdd(state.files.map((f) => f.file));

  const goToReview = (filename: string, outcome: OpenOutcome) =>
    navigate('/review', { state: { opened: { filename, ...outcome } } });

  /** Opens an export (no AI): the editor is restored from the file's embedded study data. */
  const open = async (file: File) => {
    setErrors([]);
    setOpening(file.name);
    try {
      goToReview(file.name, await openExport(file));
    } catch (err) {
      setErrors([
        err instanceof ApiError ? err.message : 'The file couldn’t be opened. Please try again.',
      ]);
    } finally {
      setOpening(null);
    }
  };

  /**
   * Opening replaces the session: with a draft, read the file first (nothing replaced yet) and
   * show what's in it next to "Replace current notes" / "Cancel" (inline, no modal).
   */
  const requestOpen = async (file: File) => {
    if (!state.studyData) {
      await open(file);
      return;
    }
    setErrors([]);
    setPreview(null);
    setOpening(file.name);
    try {
      setPreview({ file, result: await readExport(file) });
    } catch (err) {
      setErrors([
        err instanceof ApiError ? err.message : 'The file couldn’t be opened. Please try again.',
      ]);
    } finally {
      setOpening(null);
    }
  };

  const replaceWithPreview = () => {
    if (!preview) return;
    setPreview(null);
    goToReview(preview.file.name, applyImport(preview.result, preview.file.name));
  };

  const handleFiles = (incoming: File[]) =>
    queueAdd(async (existing) => {
      // A notes.jpg export (or .html/.zip/.json) dropped here is opened, never sent to the AI.
      const { exports, pages } = await splitExports(incoming);
      if (exports.length === 1 && pages.length === 0) {
        await requestOpen(exports[0]!);
        return [];
      }
      const exportProblems = exports.map(
        (f) => `${f.name} is a notes.jpg file. Open it on its own with “Open a notes.jpg file”.`,
      );
      const { accepted, errors: problems } = await validateFilesAsync(pages, existing, limits);
      addFiles(accepted);
      setErrors([...exportProblems, ...problems]);
      if (problems.length === 0 && exportProblems.length === 0 && accepted.length > 0) {
        navigate('/preview');
      }
      return accepted.map((a) => a.file);
    });

  const fileCount = state.files.length;

  return (
    <section className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center pt-4 pb-16 text-center sm:pb-28">
      <h1 className="text-display font-semibold text-balance">Your notes, ready to study.</h1>
      <p className="mt-4 max-w-md text-body text-pretty text-ink-muted">
        Turn your notes into a study guide.
      </p>

      <div className="mt-10 w-full">
        <DropZone onFiles={(files) => void handleFiles(files)} limits={limits} />
      </div>

      <ErrorList errors={errors} className="mt-5 w-full" />
      {preview && state.studyData ? (
        <ImportPreview
          file={preview.file}
          result={preview.result}
          currentTitle={state.studyData.title.trim() || 'Untitled notes'}
          onReplace={replaceWithPreview}
          onCancel={() => setPreview(null)}
        />
      ) : null}
      <p aria-live="polite" className="mt-3 text-small text-ink-muted empty:hidden">
        {opening ? `Opening ${opening}…` : announcement}
      </p>

      <div className="mt-4 flex flex-col items-center gap-1">
        {fileCount > 0 ? (
          <Link to="/preview" className={textLink}>
            Continue with {fileCount} {fileCount === 1 ? 'file' : 'files'}
            <ArrowRight size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </Link>
        ) : null}
        {state.studyData ? (
          <Link to="/review" className={textLink}>
            Continue editing “{state.studyData.title.trim() || 'Untitled notes'}”
            <ArrowRight size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </Link>
        ) : null}
        <button
          type="button"
          className={textLink}
          disabled={opening !== null}
          onClick={() => openInputRef.current?.click()}
        >
          <FolderOpen size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          Open a notes.jpg file
        </button>
        <input
          ref={openInputRef}
          type="file"
          accept={OPEN_FILE_ACCEPT}
          aria-label="Open a notes.jpg file"
          tabIndex={-1}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void requestOpen(file);
          }}
        />
      </div>

      {recovery ? (
        <div data-testid="recovery" className="mt-6 flex w-full flex-col items-center gap-1">
          {confirmDiscard ? (
            <div role="group" aria-labelledby="discard-previous-title" className="text-small">
              <p id="discard-previous-title" className="text-ink-muted">
                Delete your previous notes, “{recovery.title}”, for good?
              </p>
              <div className="mt-2 flex justify-center gap-2">
                <button
                  type="button"
                  className={smallSecondaryButton}
                  onClick={() => {
                    discardPrevious();
                    setConfirmDiscard(false);
                    setAnnouncement('Previous notes deleted.');
                  }}
                >
                  Delete for good
                </button>
                <button
                  type="button"
                  className={smallGhostButton}
                  onClick={() => setConfirmDiscard(false)}
                >
                  Keep them
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-center gap-x-2">
              <button
                type="button"
                className={textLink}
                onClick={() => {
                  const title = recovery.title;
                  recoverPrevious();
                  setPreview(null);
                  setAnnouncement(`Recovered “${title}”.`);
                }}
              >
                <RotateCcw size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                Recover your previous notes: {recovery.title}
                {formatDate(recovery.updatedAt) ? ` · ${formatDate(recovery.updatedAt)}` : ''}
              </button>
              <button
                type="button"
                className={textLink}
                aria-label="Delete previous notes"
                onClick={() => setConfirmDiscard(true)}
              >
                Delete
              </button>
            </div>
          )}
          {!recovery.hasOriginals && !confirmDiscard ? (
            <p className="meta">Their photos weren’t kept.</p>
          ) : null}
        </div>
      ) : null}

      <p className="mt-8 max-w-md text-small text-pretty text-ink-subtle">
        Please don’t upload anything sensitive.
      </p>
    </section>
  );
}

interface ImportPreviewProps {
  file: File;
  result: ImportResult;
  currentTitle: string;
  onReplace: () => void;
  onCancel: () => void;
}

/** What an export holds, shown before it replaces the current notes. */
function ImportPreview({ file, result, currentTitle, onReplace, onCancel }: ImportPreviewProps) {
  const { data } = result;
  const originals = result.originals.length;
  const counts = [
    plural(data.pages.length, 'page'),
    plural(data.topics.length, 'topic'),
    plural(data.flashcards.length, 'flashcard'),
    plural(data.quiz.length, 'quiz question'),
  ].join(' · ');
  return (
    <div
      role="group"
      aria-labelledby="replace-draft-title"
      data-testid="replace-draft"
      className="panel mt-5 w-full p-4 text-left"
    >
      <p id="replace-draft-title" className="text-ui text-ink">
        Open “{file.name}”?
      </p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-small">
        <dt className="text-ink-subtle">Title</dt>
        <dd className="min-w-0 break-words text-ink">{data.title.trim() || 'Untitled notes'}</dd>
        {data.subject?.trim() ? (
          <>
            <dt className="text-ink-subtle">Subject</dt>
            <dd className="min-w-0 break-words text-ink">{data.subject.trim()}</dd>
          </>
        ) : null}
        <dt className="text-ink-subtle">Contents</dt>
        <dd className="text-ink">{counts}</dd>
        <dt className="text-ink-subtle">Photos</dt>
        <dd className="text-ink">
          {originals > 0 ? plural(originals, 'original page') : 'None included'}
          {result.originalsOmitted > 0 ? ` (${result.originalsOmitted} left out)` : ''}
        </dd>
      </dl>
      <p className="mt-3 text-small text-ink-muted">
        It replaces the notes you’re editing, “{currentTitle}”. You can recover them from this page
        afterwards.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={smallSecondaryButton} onClick={onReplace}>
          Replace current notes
        </button>
        <button type="button" className={smallGhostButton} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
