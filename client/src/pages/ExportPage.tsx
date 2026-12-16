import { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { primaryButton, textLink } from '../components/ui';
import { ApiError, exportStudyFile, type ExportFormat } from '../lib/api';
import { detectPlatform, downloadBlob, originalImageNames, type Platform } from '../lib/download';
import { RENAME_STEPS, renameHint } from '../lib/renameHelp';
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

const NEEDS_FIXES = 'Fill in the empty fields first';
const MAX_LISTED_ISSUES = 5;

export function ExportPage() {
  const { state } = useSession();
  const data = state.studyData;
  // Uploaded files of this session + originals restored from an opened file / added pages.
  const allFiles = [...state.files, ...state.keptOriginals];
  const images = allFiles.filter((f) => f.kind === 'image');
  const [selected, setSelected] = useState<FormatId | null>('jpg');
  const [message, setMessage] = useState('');
  /** Name of the notes.jpg just downloaded: shows how to rename it. */
  const [renameHelp, setRenameHelp] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const [platform] = useState(() => detectPlatform());
  // Don't leave a request running (or a download starting) after leaving the page.
  useEffect(() => () => abortRef.current?.abort(), []);

  if (!data) return <Navigate to="/" replace />;

  // Exports are made from the EDITED draft, validated with the strict schema (Phase 5–6 send
  // `ready.data`). Empty required fields block every study-data format.
  const ready = prepareExportData(data);
  const studyUnavailable = ready.ok ? null : NEEDS_FIXES;
  // Every uploaded file (images and PDFs) still in memory goes into the package's originals/.
  const originals = allFiles.map((f) => f.file);
  // Opened from biology-notes.jpg → biology-notes-v2.jpg, so the original is never overwritten.
  const slug = exportBaseName(data.title, state.origin);
  const imageNames = originalImageNames(data.title, images);

  const imagesUnavailable =
    images.length > 0
      ? null
      : allFiles.length > 0
        ? 'No images in this session (only PDFs were uploaded)'
        : 'Original images aren’t kept after the page is reloaded';

  const missingOriginalsNote =
    originals.length > 0
      ? undefined
      : 'Your uploaded photos aren’t included — they aren’t kept after the page is reloaded.';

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
      try {
        const blob = await exportStudyFile(format, ready.data, {
          signal: controller.signal,
          originals: sent,
        });
        downloadBlob(blob, filename);
        setMessage(FORMAT_COPY[format].done(filename, sent.length));
        if (format === 'jpg') setRenameHelp(filename);
      } catch (err) {
        setMessage('');
        setError(
          err instanceof ApiError ? err.message : 'The file couldn’t be made. Please try again.',
        );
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
  };

  const renderOption = (option: FormatOption) => {
    const disabled = option.unavailable !== null;
    const inputId = `format-${option.id}`;
    return (
      <label
        key={option.id}
        htmlFor={inputId}
        className={`flex gap-3 py-2.5 transition-colors duration-150 ${
          disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-black/[0.015]'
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
          className="mt-1 size-4 shrink-0 accent-ink"
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span
              className={`text-[15px] font-medium ${disabled ? 'text-ink-subtle' : 'text-ink'}`}
            >
              {option.name}
            </span>
            {option.id !== 'jpg' ? (
              <span className="text-[13px] text-ink-subtle">.{option.ext}</span>
            ) : null}
            {option.recommended ? (
              <span className="text-[12px] text-ink-muted">Recommended</span>
            ) : null}
          </span>
          <span
            id={`${inputId}-desc`}
            className={`mt-0 block text-[13px] leading-snug ${disabled ? 'text-ink-subtle' : 'text-ink-muted'}`}
          >
            {option.description}
            {!disabled && option.hint ? (
              <span data-testid="rename-hint" className="mt-0.5 block text-[13px] text-ink-subtle">
                {option.hint}
              </span>
            ) : null}
            {!disabled && option.note ? (
              <span className="mt-0.5 block text-[13px] text-ink-subtle">{option.note}</span>
            ) : null}
            {disabled ? (
              <span className="mt-0.5 block text-[13px] text-ink-subtle">{option.unavailable}</span>
            ) : null}
          </span>
        </span>
      </label>
    );
  };

  return (
    <section className="mx-auto w-full max-w-2xl pt-1 pb-24 sm:pt-4">
      <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Choose a format</h1>
      <p className="mt-1 text-[14px] text-ink-muted">
        Files are made from your reviewed notes, “{data.title}”.
      </p>
      {state.origin ? (
        <p className="mt-1 text-[13px] text-ink-subtle">
          Opened from {state.origin.filename}. New files get a new name, so the original isn’t
          replaced.
        </p>
      ) : null}

      <p aria-live="polite" className="mt-3 text-[13px] text-ink-muted empty:hidden">
        {message}
      </p>
      {renameHelp ? <RenameHelp filename={renameHelp} platform={platform} /> : null}
      {error ? (
        <p role="alert" className="mt-1 text-[13px] text-[#9a3412]">
          {error}
        </p>
      ) : null}

      {!ready.ok ? (
        <div className="mt-6 border-l-2 border-[#c2410c] py-1 pl-4 text-[14px] text-ink-muted">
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
                  className={`${textLink} underline decoration-[#cfcec8]`}
                >
                  {issue.message}
                </Link>
              </li>
            ))}
          </ul>
          {ready.issues.length > MAX_LISTED_ISSUES ? (
            <p className="mt-1 text-[13px] text-ink-subtle">
              and {ready.issues.length - MAX_LISTED_ISSUES} more
            </p>
          ) : null}
        </div>
      ) : null}

      <fieldset className="mt-5">
        <legend className="sr-only">Export format</legend>
        <div className="border-y border-line">{renderOption(flagship)}</div>
        <p className="mt-5 mb-1 text-[12.5px] text-ink-subtle">Or download one format</p>
        <div className="divide-y divide-line border-y border-line">{others.map(renderOption)}</div>
      </fieldset>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-paper/90 backdrop-blur supports-[backdrop-filter]:bg-paper/75">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-5 py-2.5 sm:px-8">
          <div className="min-w-0 text-[13px] leading-snug">
            <span className="text-ink-subtle">File name </span>
            {filenamePreview ? (
              <span data-testid="filename-preview" className="font-medium break-all text-ink">
                {filenamePreview}
              </span>
            ) : (
              <span className="text-ink-subtle">— choose an available format</span>
            )}
          </div>
          <button
            type="button"
            className={`${primaryButton} h-10 shrink-0`}
            disabled={!current || busy}
            onClick={() => void generate()}
            aria-busy={busy}
          >
            {busy ? 'Generating…' : 'Generate'}
          </button>
        </div>
      </div>

      <div className="mt-6">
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
    <div data-testid="rename-help" className="mt-3 border-l-2 border-line pl-3 text-[13px]">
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
        <p data-testid="rename-steps" data-platform={platform} className="mt-3 text-ink">
          <span className="font-medium">{mine.label}: </span>
          {mine.steps(base)}
        </p>
      ) : null}
      <details className="mt-2 text-ink-muted" open={!mine}>
        <summary className="cursor-pointer text-ink-subtle">
          {mine ? 'On other devices' : 'How to change the ending'}
        </summary>
        <ul className="mt-1 space-y-1">
          {rest.map((p) => (
            <li key={p}>
              <span className="font-medium text-ink">{RENAME_STEPS[p].label}: </span>
              {RENAME_STEPS[p].steps(base)}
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
