import { ArrowRight, FolderOpen } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DropZone } from '../components/DropZone';
import { ErrorList } from '../components/ErrorList';
import { ICON_STROKE, secondaryButton, textLink } from '../components/ui';
import { ApiError } from '../lib/api';
import { OPEN_FILE_ACCEPT, splitExports } from '../lib/exportFiles';
import { validateFiles } from '../lib/validation';
import { useSession } from '../state/context';

export function HomePage() {
  const { state, limits, addFiles, openExport } = useSession();
  const navigate = useNavigate();
  const [errors, setErrors] = useState<string[]>([]);
  const [opening, setOpening] = useState<string | null>(null);
  /** A file waiting for "Replace" because opening it would discard the current draft. */
  const [pendingOpen, setPendingOpen] = useState<File | null>(null);
  const openInputRef = useRef<HTMLInputElement>(null);

  /** Opens an export (no AI): the editor is restored from the file's embedded study data. */
  const open = async (file: File) => {
    setErrors([]);
    setOpening(file.name);
    try {
      const outcome = await openExport(file);
      navigate('/review', { state: { opened: { filename: file.name, ...outcome } } });
    } catch (err) {
      setErrors([
        err instanceof ApiError ? err.message : 'The file couldn’t be opened. Please try again.',
      ]);
    } finally {
      setOpening(null);
    }
  };

  /** Opening replaces the session: ask first when there is a draft to lose (inline, no modal). */
  const requestOpen = async (file: File) => {
    if (state.studyData) {
      setErrors([]);
      setPendingOpen(file);
      return;
    }
    await open(file);
  };

  const handleFiles = async (incoming: File[]) => {
    // A notes.jpg export (or .html/.zip/.json) dropped here is opened, never sent to the AI.
    const { exports, pages } = await splitExports(incoming);
    if (exports.length === 1 && pages.length === 0) {
      await requestOpen(exports[0]!);
      return;
    }
    const exportProblems = exports.map(
      (f) => `${f.name} is a notes.jpg file. Open it on its own with “Open a notes.jpg file”.`,
    );
    const { accepted, errors: problems } = validateFiles(
      pages,
      state.files.map((f) => f.file),
      limits,
    );
    addFiles(accepted);
    setErrors([...exportProblems, ...problems]);
    if (problems.length === 0 && exportProblems.length === 0 && accepted.length > 0) {
      navigate('/preview');
    }
  };

  const fileCount = state.files.length;

  return (
    <section className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center pt-6 pb-16 text-center sm:pb-24">
      <h1 className="text-[34px] leading-[1.1] font-semibold tracking-tight text-balance sm:text-5xl">
        Your notes, ready to study.
      </h1>
      <p className="mt-4 text-base text-pretty text-ink-muted sm:text-lg">
        Turn your handwritten notes into useful study materials.
      </p>

      <div className="mt-10 w-full">
        <DropZone onFiles={(files) => void handleFiles(files)} limits={limits} />
      </div>

      <ErrorList errors={errors} className="mt-5 w-full" />
      {pendingOpen && state.studyData ? (
        <div
          role="group"
          aria-labelledby="replace-draft-title"
          data-testid="replace-draft"
          className="mt-5 w-full rounded-md border border-line p-4 text-left"
        >
          <p id="replace-draft-title" className="text-[14px] text-ink">
            Opening “{pendingOpen.name}” replaces the notes you’re editing, “
            {state.studyData.title.trim() || 'Untitled notes'}”.
          </p>
          <p className="mt-1 text-[13px] text-ink-muted">
            Download them first if you want to keep them.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className={`${secondaryButton} h-9 px-4 text-[14px]`}
              onClick={() => {
                const file = pendingOpen;
                setPendingOpen(null);
                void open(file);
              }}
            >
              Replace and open
            </button>
            <button
              type="button"
              className={`${textLink} h-9 px-2`}
              onClick={() => setPendingOpen(null)}
            >
              Keep editing
            </button>
          </div>
        </div>
      ) : null}
      <p aria-live="polite" className="mt-3 text-[14px] text-ink-muted">
        {opening ? `Opening ${opening}…` : ''}
      </p>

      <div className="mt-3 flex flex-col items-center gap-3">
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

      <p className="mt-8 max-w-md text-[12.5px] leading-relaxed text-pretty text-ink-subtle">
        Your pages are sent to Google’s Gemini API to be read. On the free tier, Google may use that
        data to improve its products, so avoid uploading anything sensitive. Opening a notes.jpg
        file you made here doesn’t send anything to the AI.
      </p>
    </section>
  );
}
