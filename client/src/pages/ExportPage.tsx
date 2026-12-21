import { Check, CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router';
import {
  ICON_STROKE,
  ghostButton,
  primaryButton,
  smallSecondaryButton,
  textLink,
} from '../components/ui';
import { ApiError, exportStudyFile, type ExportFormat } from '../lib/api';
import { prepareUploads } from '../lib/shrink';
import { detectPlatform, downloadBlob, originalImageNames, type Platform } from '../lib/download';
import { RENAME_STEPS, renameHint, renameIntro } from '../lib/renameHelp';
import { exportBaseName } from '../lib/exportFiles';
import { prepareExportData } from '../lib/issues';
import { useSession } from '../state/context';

// The flagship notes.jpg (id 'jpg') leads the list and is the default (D69).
type FormatId = ExportFormat | 'originals';

interface FormatOption {
  id: FormatId;
  name: string;
  ext: string;
  description: string;
  /** Extra line under the description (e.g. what a package will leave out). */
  note?: string;
  /** Short tip shown under the description while the option is available. */
  hint?: string;
  recommended?: boolean;
  /** Reason the format can't be generated right now, or null when available. */
  unavailable: string | null;
}

/** Busy and success messages for the server-generated formats. */
const FORMAT_COPY: Record<
  ExportFormat,
  { busy: string; done: (file: string, originals: number) => string }
> = {
  jpg: {
    busy: 'Making your notes.jpg…',
    done: (f, n) =>
      `Downloaded ${f}${n > 0 ? ` with your ${n} original file${n === 1 ? '' : 's'} inside` : ''}.`,
  },
  html: {
    busy: 'Making your study site…',
    done: (f) => `Downloaded ${f}. Open it in any browser — it works offline.`,
  },
  pdf: {
    busy: 'Making your reviewer…',
    done: (f) => `Downloaded ${f}. Print it or read it on any device.`,
  },
  docx: {
    busy: 'Making your Word document…',
    done: (f) => `Downloaded ${f}. Open it in Word, Google Docs or Pages.`,
  },
  zip: {
    busy: 'Packing your files…',
    done: (f, n) =>
      `Downloaded ${f}${n > 0 ? ` with your ${n} original file${n === 1 ? '' : 's'}` : ''}. Unzip it to see every format.`,
  },
};

/** What happened to each format in this visit (shown on its row). */
type FormatStatus =
  | { state: 'busy' }
  | { state: 'saved'; filename: string }
  | { state: 'failed' }
  | { state: 'cancelled' };

const NEEDS_FIXES = 'Fill in the empty fields first';
const MAX_LISTED_ISSUES = 5;

export function ExportPage() {
  const { state, limits, originalsSave, restoring } = useSession();
  const data = state.studyData;
  // Uploaded files of this session + originals restored from an opened file / added pages.
  const allFiles = [...state.files, ...state.keptOriginals];
  const images = allFiles.filter((f) => f.kind === 'image');
  const [selected, setSelected] = useState<FormatId | null>('jpg');
  const [message, setMessage] = useState('');
  /** Name of the notes.jpg just downloaded: shows how to rename it. */
  const [renameHelp, setRenameHelp] = useState<string | null>(null);
  const [error, setError] = useState('');
  /** Whether "Try again" makes sense for the last error (not for invalid notes). */
  const [retryable, setRetryable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statuses, setStatuses] = useState<Partial<Record<FormatId, FormatStatus>>>({});
  const setStatus = (id: FormatId, status: FormatStatus) =>
    setStatuses((prev) => ({ ...prev, [id]: status }));
  const abortRef = useRef<AbortController | null>(null);
  const [platform] = useState(() => detectPlatform());
  // Don't leave a request running (or a download starting) after leaving the page.
  useEffect(() => () => abortRef.current?.abort(), []);

  if (!data) return restoring ? null : <Navigate to="/" replace />;

  // Exports are made from the EDITED draft, validated with the strict schema (Phase 5–6 send
  // `ready.data`). Empty required fields block every study-data format.
  const ready = prepareExportData(data);
  const studyUnavailable = ready.ok ? null : NEEDS_FIXES;
  // Every uploaded file (images and PDFs) still in memory goes into the package's originals/.
  const originals = allFiles.map((f) => f.file);
  // Opened from biology-notes.jpg → biology-notes-v2.jpg, so the original is never overwritten.
  const slug = exportBaseName(data.title, state.origin);
  const imageNames = originalImageNames(data.title, images);

  // Photos are kept in this browser (IndexedDB) and come back after a reload, unless the browser
  // can't store them (`unavailable`) or the last write failed (`failed`, e.g. storage full).
  const imagesUnavailable =
    images.length > 0
      ? null
      : allFiles.length > 0
        ? 'No images in this session (only PDFs were uploaded)'
        : originalsSave === 'saved'
          ? 'No original photos are kept with these notes'
          : originalsSave === 'unavailable'
            ? 'Original images aren’t kept after a reload in this browser'
            : 'Original images couldn’t be stored in this browser (storage may be full), so they weren’t kept after the reload';

  const missingOriginalsNote =
    originals.length > 0
      ? originalsSave === 'saved'
        ? undefined
        : 'Your photos are only kept until this page is reloaded in this browser — export now to keep them inside.'
      : originalsSave === 'saved'
        ? 'No original photos are kept with these notes, so none are included.'
        : originalsSave === 'unavailable'
          ? 'Your uploaded photos aren’t included — this browser can’t keep them after a reload.'
          : 'Your uploaded photos aren’t included — they couldn’t be stored in this browser (storage may be full).';

  const flagship: FormatOption = {
    id: 'jpg',
    name: 'notes.jpg',
    ext: 'jpg',
    description: 'One file. Rename it to .html to study, .pdf to print, .zip for everything.',
    note: missingOriginalsNote,
    hint: renameHint(platform),
    recommended: true,
    unavailable: studyUnavailable,
  };

  const others: FormatOption[] = [
    {
      id: 'html',
      name: 'Interactive study site',
      ext: 'html',
      description: 'Summary, flashcards, quiz and mind map in one file that works offline.',
      unavailable: studyUnavailable,
    },
    {
      id: 'pdf',
      name: 'Printable reviewer',
      ext: 'pdf',
      description: 'A clean document for printing or reading on any device.',
      unavailable: studyUnavailable,
    },
    {
      id: 'docx',
      name: 'Word document',
      ext: 'docx',
      description: 'Editable in Word, Google Docs or Pages.',
      unavailable: studyUnavailable,
    },
    {
      id: 'zip',
      name: 'Complete package',
      ext: 'zip',
      description: 'Every format plus the study data, CSV files and your original images.',
      note: missingOriginalsNote,
      unavailable: studyUnavailable,
    },
    {
      id: 'originals',
      name: 'Original images',
      ext: 'jpg',
      description: 'The photos you uploaded, unchanged.',
      unavailable: imagesUnavailable,
    },
  ];

  const options = [flagship, ...others];
  const current = options.find((o) => o.id === selected && o.unavailable === null) ?? null;

  const filenamePreview = (() => {
    if (!current) return null;
    if (current.id === 'originals') {
      return imageNames.length === 1
        ? imageNames[0]!
        : `${imageNames[0]} … ${imageNames[imageNames.length - 1]} (${imageNames.length} files)`;
    }
    return `${slug}.${current.ext}`;
  })();

  const generate = async () => {
    if (!current) return;
    if (current.id !== 'originals') {
      if (!ready.ok) return;
      const format = current.id;
      const filename = `${slug}.${current.ext}`;
      const sent = format === 'zip' || format === 'jpg' ? originals : [];
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setBusy(true);
      setError('');
      setRenameHelp(null);
      setMessage(FORMAT_COPY[format].busy);
      setStatus(format, { state: 'busy' });
      try {
        // Light copies of the photos go into the package; "Original images" stays full size.
        const lightOriginals = await prepareUploads(sent, limits.maxFileBytes);
        if (controller.signal.aborted) {
          setMessage('Cancelled. Nothing was downloaded.');
          setStatus(format, { state: 'cancelled' });
          return;
        }
        const blob = await exportStudyFile(format, ready.data, {
          signal: controller.signal,
          originals: lightOriginals,
        });
        downloadBlob(blob, filename);
        setMessage(FORMAT_COPY[format].done(filename, sent.length));
        setStatus(format, { state: 'saved', filename });
        if (format === 'jpg') setRenameHelp(filename);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'ABORTED') {
          setMessage('Cancelled. Nothing was downloaded.');
          setStatus(format, { state: 'cancelled' });
          return;
        }
        setMessage('');
        setStatus(format, { state: 'failed' });
        setError(
          err instanceof ApiError
            ? err.message
            : `The ${current.name.toLowerCase()} file couldn’t be made. Please try again.`,
        );
        setRetryable(!(err instanceof ApiError) || err.retryable);
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    setRenameHelp(null);
    for (const [i, item] of images.entries()) {
      downloadBlob(item.file, imageNames[i]!);
      // Space out downloads so browsers don't drop all but the first.
      if (i < images.length - 1) await new Promise((r) => setTimeout(r, 350));
    }
    setBusy(false);
    setMessage(images.length === 1 ? 'Download started.' : `Started ${images.length} downloads.`);
    setStatus('originals', {
      state: 'saved',
      filename: imageNames.length === 1 ? imageNames[0]! : `${imageNames.length} files`,
    });
  };

  const cancel = () => abortRef.current?.abort();

  const renderOption = (option: FormatOption) => {
    const disabled = option.unavailable !== null;
    const inputId = `format-${option.id}`;
    return (
      <label
        key={option.id}
        htmlFor={inputId}
        className={`flex gap-3 px-4 py-3.5 transition-colors duration-150 has-[:checked]:bg-sunken ${
          disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-sunken'
        }`}
      >
        <input
          id={inputId}
          type="radio"
          name="format"
          value={option.id}
          checked={selected === option.id && !disabled}
          disabled={disabled}
          onChange={() => setSelected(option.id)}
          aria-describedby={`${inputId}-desc`}
          className="mt-1 size-4 shrink-0 cursor-[inherit] accent-ink"
        />
        <span
          aria-hidden="true"
          className={`w-12 shrink-0 pt-0.5 font-mono text-small ${disabled ? 'text-faint' : 'text-ink-muted'}`}
        >
          .{option.ext}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className={`text-ui font-medium ${disabled ? 'text-ink-subtle' : 'text-ink'}`}>
              {option.name}
            </span>
            {option.recommended ? (
              <span className="rounded-sm bg-ink px-1.5 py-0.5 text-micro font-medium text-paper">
                Recommended
              </span>
            ) : null}
          </span>
          <span
            id={`${inputId}-desc`}
            className={`block text-small leading-snug ${disabled ? 'text-ink-subtle' : 'text-ink-muted'}`}
          >
            {option.description}
            {!disabled && option.hint ? (
              <span data-testid="rename-hint" className="mt-0.5 block text-small text-ink-subtle">
                {option.hint}
              </span>
            ) : null}
            {!disabled && option.note ? (
              <span className="mt-0.5 block text-small text-ink-subtle">{option.note}</span>
            ) : null}
            {disabled ? (
              <span className="mt-0.5 block text-small text-ink-subtle">{option.unavailable}</span>
            ) : null}
          </span>
          <RowStatus id={option.id} status={statuses[option.id]} />
        </span>
      </label>
    );
  };

  return (
    <section className="mx-auto w-full max-w-2xl pt-4 pb-32 sm:pt-8">
      <h1 className="text-title font-semibold">Choose a format</h1>
      <p className="mt-2 text-ui text-ink-muted">
        Files are made from your reviewed notes, “{data.title}”.
      </p>
      {state.origin ? (
        <p className="mt-1 text-small text-ink-subtle">
          Opened from {state.origin.filename}. New files get a new name, so the original isn’t
          replaced.
        </p>
      ) : null}

      <p aria-live="polite" className="mt-4 text-small text-ink-muted empty:hidden">
        {message}
      </p>
      {renameHelp ? <RenameHelp filename={renameHelp} platform={platform} /> : null}
      {error ? (
        <div role="alert" className="notice notice-error mt-3 items-start text-ink">
          <CircleAlert
            size={16}
            strokeWidth={ICON_STROKE}
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-danger"
          />
          <div className="min-w-0 flex-1">
            <p>{error}</p>
            <p className="mt-0.5 text-ink-muted">Your notes are unchanged.</p>
          </div>
          {retryable && current && !busy ? (
            <button
              type="button"
              className={`${smallSecondaryButton} shrink-0`}
              onClick={() => void generate()}
            >
              Try again
            </button>
          ) : null}
        </div>
      ) : null}

      {!ready.ok ? (
        <div className="notice notice-error mt-6 flex-col gap-0 text-ui text-ink-muted">
          <p className="font-medium text-ink">Some fields are empty</p>
          <p className="mt-0.5">Study files can’t be made until they’re filled in.</p>
          <ul className="mt-2 space-y-1">
            {ready.issues.slice(0, MAX_LISTED_ISSUES).map((issue) => (
              <li key={issue.fieldId}>
                <Link
                  to={`/review?${new URLSearchParams({
                    ...(issue.section ? { section: issue.section } : {}),
                    focus: issue.fieldId,
                  }).toString()}`}
                  className={`${textLink} underline decoration-line-strong`}
                >
                  {issue.message}
                </Link>
              </li>
            ))}
          </ul>
          {ready.issues.length > MAX_LISTED_ISSUES ? (
            <p className="mt-1 text-small text-ink-subtle">
              and {ready.issues.length - MAX_LISTED_ISSUES} more
            </p>
          ) : null}
        </div>
      ) : null}

      <fieldset className="mt-6">
        <legend className="sr-only">Export format</legend>
        <div className="panel overflow-hidden border-ink">{renderOption(flagship)}</div>
        <p className="label mt-8 mb-2">Or download one format</p>
        <div className="panel divide-y divide-line overflow-hidden">{others.map(renderOption)}</div>
      </fieldset>

      <div className="action-bar">
        <div className="action-bar-inner max-w-2xl">
          <div className="min-w-0 text-small leading-snug">
            <span className="text-ink-subtle">File name </span>
            {filenamePreview ? (
              <span
                data-testid="filename-preview"
                className="font-mono text-small font-medium break-all text-ink"
              >
                {filenamePreview}
              </span>
            ) : (
              <span className="text-ink-subtle">— choose an available format</span>
            )}
          </div>
          <div className="flex shrink-0 gap-2">
            {Object.values(statuses).some((st) => st?.state === 'busy') ? (
              <button type="button" className={ghostButton} onClick={cancel}>
                Cancel
              </button>
            ) : null}
            <button
              type="button"
              className={primaryButton}
              disabled={!current || busy}
              onClick={() => void generate()}
              aria-busy={busy}
            >
              {busy ? 'Generating…' : 'Generate'}
            </button>
          </div>
        </div>
      </div>

      <div className="mt-8">
        <Link to="/review" className={textLink}>
          Back to review
        </Link>
      </div>
    </section>
  );
}

/** Quiet "how to use it" shown after notes.jpg is downloaded. */
function RenameHelp({ filename, platform }: { filename: string; platform: Platform }) {
  const base = filename.replace(/\.jpg$/, '');
  const rows: [string, string][] = [
    ['.html', 'the study guide — summary, flashcards, quiz and mind map. Works offline.'],
    ['.pdf', 'the printable reviewer.'],
    ['.zip', 'everything in one package: each format, the study data and any photos.'],
  ];
  const mine = platform === 'other' ? null : RENAME_STEPS[platform];
  const rest = (Object.keys(RENAME_STEPS) as (keyof typeof RENAME_STEPS)[]).filter(
    (p) => p !== platform,
  );
  return (
    <div data-testid="rename-help" className="notice mt-4 flex-col gap-0 text-small">
      <p className="text-ink">It opens as a picture. Rename it to use it another way:</p>
      <dl className="mt-2 space-y-1 text-ink-muted">
        {rows.map(([ext, what]) => (
          <div key={ext} className="sm:flex sm:gap-4">
            <dt className="font-medium break-all text-ink sm:w-52 sm:shrink-0">
              {base}
              {ext}
            </dt>
            <dd className="min-w-0">{what}</dd>
          </div>
        ))}
      </dl>
      {mine ? (
        <div data-testid="rename-steps" data-platform={platform} className="mt-3 text-ink">
          <p>
            <span className="font-medium">{mine.label}: </span>
            {renameIntro(mine, base)}
          </p>
          <StepList steps={mine.steps(base)} className="mt-1.5 text-ink" />
        </div>
      ) : null}
      <details className="mt-2 text-ink-muted" open={!mine}>
        <summary className="cursor-pointer text-ink-subtle">
          {mine ? 'On other devices' : 'How to change the ending'}
        </summary>
        <ul className="mt-1 space-y-1">
          {rest.map((p) => (
            <li key={p}>
              <span className="font-medium text-ink">{RENAME_STEPS[p].label}: </span>
              {renameIntro(RENAME_STEPS[p], base)}
              <StepList steps={RENAME_STEPS[p].steps(base)} className="mt-1" />
            </li>
          ))}
        </ul>
      </details>
      <p className="mt-2 text-ink-subtle">
        Nothing is converted — the same file opens in every format. Can’t rename it? Download the
        .html, .pdf or .zip on its own below.
      </p>
    </div>
  );
}

function StepList({ steps, className = '' }: { steps: string[]; className?: string }) {
  return (
    <ol className={`list-decimal space-y-0.5 pl-5 ${className}`}>
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}

/** Per-format status on its row: making, saved (with the file name), failed or cancelled. */
function RowStatus({ id, status }: { id: FormatId; status: FormatStatus | undefined }) {
  if (!status) return null;
  return (
    <span
      data-testid={`format-status-${id}`}
      className="mt-1.5 flex min-w-0 items-center gap-1.5 text-small"
    >
      {status.state === 'busy' ? (
        <span className="text-ink-muted">Making…</span>
      ) : status.state === 'saved' ? (
        <>
          <Check size={14} strokeWidth={ICON_STROKE} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 text-ink">
            Saved <span className="font-mono break-all">{status.filename}</span>
          </span>
        </>
      ) : status.state === 'failed' ? (
        <span className="text-danger">Not made — see the message above</span>
      ) : (
        <span className="text-ink-subtle">Cancelled</span>
      )}
    </span>
  );
}
