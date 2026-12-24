import { LIMITS } from '@notes-jpg/shared';
import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { AddFilesTile } from '../components/AddFilesTile';
import { ErrorList } from '../components/ErrorList';
import { PageTile } from '../components/PageTile';
import { PageZoom } from '../components/PageZoom';
import { ProcessingPanel } from '../components/ProcessingPanel';
import { SelectBar } from '../components/SelectBar';
import { TypeNotes } from '../components/TypeNotes';
import { UndoToast } from '../components/review/UndoToast';
import { primaryButton, smallGhostButton } from '../components/ui';
import type { TypedPage } from '../lib/api';
import { formatBytes, typedPages } from '../lib/files';
import { rotateClockwise } from '../lib/rotate';
import { useSerialAdd } from '../lib/useSerialAdd';
import {
  filesLeftText,
  maxInputBytes,
  summarizeAdded,
  validateFilesAsync,
} from '../lib/validation';
import { useSession } from '../state/context';

export function PreviewPage() {
  const session = useSession();
  const { state, limits } = session;
  const navigate = useNavigate();
  const [errors, setErrors] = useState<string[]>([]);
  /** Visible line after files are picked: added / skipped / not added. */
  const [addedNote, setAddedNote] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [zoomId, setZoomId] = useState<string | null>(null);
  const zoomTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const selectToggleRef = useRef<HTMLButtonElement>(null);
  /** Pages being turned right now (the tile shows a busy state). */
  const [rotatingIds, setRotatingIds] = useState<ReadonlySet<string>>(() => new Set());
  /** The typing screen, and what was typed for each page (kept while going back and forth). */
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>({});
  /** Guards against a second "Process notes" (double click) while one request runs. */
  const runningRef = useRef(false);
  const cancelledRef = useRef(false);
  /** Element to focus after a dialog or mode closes (a new object each time, so it always runs). */
  /** `'select'` means the Select button, which only exists again after the mode ends. */
  const [restoreFocus, setRestoreFocus] = useState<{ el: HTMLElement | 'select' | null } | null>(
    null,
  );

  useEffect(() => {
    const el = restoreFocus?.el === 'select' ? selectToggleRef.current : restoreFocus?.el;
    if (el?.isConnected) el.focus();
  }, [restoreFocus]);

  // Leaving Preview ends the undo window for removed pages (their object URLs are freed).
  const { dismissFileUndo } = session;
  useEffect(() => () => dismissFileUndo(), [dismissFileUndo]);
  const queueAdd = useSerialAdd(state.files.map((f) => f.file));

  if (state.files.length === 0) return session.restoring ? null : <Navigate to="/" replace />;

  const busy =
    state.status === 'uploading' || state.status === 'processing' || rotatingIds.size > 0;
  const total = state.files.length;
  const zoomIndex = zoomId ? state.files.findIndex((f) => f.id === zoomId) : -1;
  // Only ids still in the list count (a page may have been removed another way).
  const selected = state.files.filter((f) => selectedIds.has(f.id)).map((f) => f.id);

  const move = (id: string, toIndex: number) => {
    const item = state.files.find((f) => f.id === id);
    if (!item || toIndex < 0 || toIndex >= total) return;
    session.moveFile(id, toIndex);
    setAnnouncement(`${item.file.name} moved to position ${toIndex + 1} of ${total}.`);
  };

  const remove = (id: string) => {
    const item = state.files.find((f) => f.id === id);
    session.removeFile(id);
    if (item) setAnnouncement(`${item.file.name} removed.`);
  };

  const addMore = (incoming: File[]) =>
    queueAdd(async (existing) => {
      const result = await validateFilesAsync(incoming, existing, limits);
      session.addFiles(result.accepted);
      setErrors(result.errors);
      const note = summarizeAdded(result);
      setAddedNote(note);
      setAnnouncement(note ? `${note}.` : '');
      return result.accepted.map((a) => a.file);
    });

  const rotate = async (id: string) => {
    const item = state.files.find((f) => f.id === id);
    if (!item || item.kind !== 'image' || rotatingIds.has(id)) return;
    const name = item.file.name;
    setRotatingIds((prev) => new Set(prev).add(id));
    setAnnouncement(`Rotating ${name}…`);
    try {
      const turned = await rotateClockwise(item.file);
      // Only if the page wasn't removed or changed in the meantime.
      if (session.replaceFile(id, turned, item.file)) {
        setAnnouncement(`${name} rotated clockwise.`);
      }
    } catch {
      setErrors([`${name} couldn’t be rotated in this browser. The page is unchanged.`]);
      setAnnouncement(`${name} couldn’t be rotated.`);
    } finally {
      setRotatingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const runProcess = async (texts?: TypedPage[]) => {
    if (runningRef.current) return;
    runningRef.current = true;
    cancelledRef.current = false;
    setSelectMode(false);
    try {
      const ok = await session.process(texts);
      if (ok) navigate('/review');
      // Cancelling while the answer is being read can surface as an error: the user asked to
      // stop, so go straight back to the pages instead.
      else if (cancelledRef.current) session.dismissError();
    } finally {
      runningRef.current = false;
    }
  };

  const cancel = () => {
    cancelledRef.current = true;
    session.cancelProcessing();
  };

  const toggleSelected = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const startSelect = () => {
    setSelectedIds(new Set());
    setSelectMode(true);
  };

  const endSelect = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
    setRestoreFocus({ el: 'select' });
  };

  const removeSelected = () => {
    const count = selected.length;
    session.removeFiles(selected);
    setAnnouncement(`${count} ${count === 1 ? 'page' : 'pages'} removed.`);
    endSelect();
  };

  const undoRemove = () => {
    const undo = session.fileUndo;
    session.undoFileRemoval();
    if (undo) {
      setAnnouncement(
        undo.count === 1 ? `${undo.names[0]} put back.` : `${undo.count} pages put back.`,
      );
    }
  };

  const openZoom = (id: string, trigger: HTMLButtonElement) => {
    zoomTriggerRef.current = trigger;
    setZoomId(id);
  };

  const closeZoom = () => {
    // Return focus to the tile of the page that was last shown (or the one that opened it).
    const last = zoomId ? state.files.find((f) => f.id === zoomId) : undefined;
    const tileButton = last
      ? document.querySelector<HTMLButtonElement>(
          `[data-zoom-for="${CSS.escape(last.id)}"] button[aria-label^="View "]`,
        )
      : null;
    setZoomId(null);
    setRestoreFocus({ el: tileButton ?? zoomTriggerRef.current });
  };

  const pdfPagesKnown = state.files.every((f) => f.kind === 'image' || f.pageCount !== undefined);
  const pageTotal = state.files.reduce(
    (n, f) => n + (f.kind === 'pdf' ? (f.pageCount ?? 0) : 1),
    0,
  );
  const summary =
    `${total} ${total === 1 ? 'file' : 'files'}` +
    (pdfPagesKnown ? ` · ${pageTotal} ${pageTotal === 1 ? 'page' : 'pages'}` : '');
  const tooManyPages = pdfPagesKnown && pageTotal > LIMITS.maxPages;

  if (typing) {
    return (
      <TypeNotes
        items={state.files}
        texts={typed}
        onText={(id, text) => setTyped((prev) => ({ ...prev, [id]: text }))}
        onPageCount={session.setPageCount}
        busy={busy}
        error={state.error}
        onBack={() => {
          session.dismissError();
          setTyping(false);
        }}
        onSubmit={() => void runProcess(typedPages(state.files, typed))}
      />
    );
  }

  const endDrag = () => {
    setDragId(null);
    setOverIndex(null);
  };

  return (
    <section className="mx-auto w-full max-w-4xl pt-4 pb-32 sm:pt-8">
      <h1 className="text-title font-semibold">Preview pages</h1>
      <p className="mt-2 max-w-prose text-ui text-ink-muted">
        Pages are read in this order. Drag to reorder, or use the arrows. Tap a page to see it
        larger.
      </p>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line pb-3">
        <p className="text-small text-ink-subtle" data-testid="files-left">
          {total >= limits.maxFiles
            ? 'File limit reached'
            : `You can add ${filesLeftText(total, limits)}`}{' '}
          <span className="whitespace-nowrap">
            (up to <span className="font-mono">{limits.maxFiles}</span> · photos{' '}
            {formatBytes(maxInputBytes('image', limits))}, PDFs {formatBytes(limits.maxFileBytes)}{' '}
            each)
          </span>
        </p>
        {selectMode ? (
          <button
            type="button"
            className={`${smallGhostButton} -mx-3`}
            onClick={() =>
              setSelectedIds(
                selected.length === total ? new Set() : new Set(state.files.map((f) => f.id)),
              )
            }
          >
            {selected.length === total ? 'Clear selection' : 'Select all'}
          </button>
        ) : (
          <button
            ref={selectToggleRef}
            type="button"
            className={`${smallGhostButton} -mx-3`}
            disabled={busy}
            onClick={startSelect}
          >
            Select
          </button>
        )}
      </div>

      <ol
        aria-label="Pages"
        className="mt-6 grid grid-cols-2 gap-x-4 gap-y-6 min-[480px]:grid-cols-3 sm:grid-cols-4 sm:gap-x-5 md:grid-cols-5"
      >
        {state.files.map((item, index) => (
          <PageTile
            key={item.id}
            item={item}
            index={index}
            total={total}
            disabled={busy}
            isDragging={dragId === item.id}
            isDropTarget={dragId !== null && overIndex === index && dragId !== item.id}
            onMove={move}
            onRemove={remove}
            onRotate={(id) => void rotate(id)}
            rotating={rotatingIds.has(item.id)}
            onPageCount={session.setPageCount}
            onDragStart={setDragId}
            onDragOverTile={setOverIndex}
            onDropOnTile={(index) => {
              if (dragId) move(dragId, index);
              endDrag();
            }}
            onDragEnd={endDrag}
            onZoom={openZoom}
            selectMode={selectMode}
            selected={selectedIds.has(item.id)}
            onToggleSelect={toggleSelected}
          />
        ))}
        {selectMode ? null : (
          <AddFilesTile
            onFiles={(files) => void addMore(files)}
            disabled={busy}
            remaining={limits.maxFiles - total}
            maxFiles={limits.maxFiles}
          />
        )}
      </ol>

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {addedNote ? (
        <p data-testid="added-note" className="mt-6 text-small text-ink-muted">
          {addedNote}
        </p>
      ) : null}
      <ErrorList errors={errors} className={addedNote ? 'mt-2' : 'mt-6'} />

      {tooManyPages ? (
        <p role="alert" className="notice notice-warn mt-6 text-ink">
          These files have {pageTotal} pages. Up to {LIMITS.maxPages} pages can be read at once —
          remove {pageTotal - LIMITS.maxPages}{' '}
          {pageTotal - LIMITS.maxPages === 1 ? 'page' : 'pages'} or split the PDF, then add the rest
          later with “Add pages”.
        </p>
      ) : null}

      {state.status === 'idle' ? (
        <div className="action-bar">
          <div className="action-bar-inner max-w-4xl">
            {selectMode ? (
              <SelectBar
                count={selected.length}
                total={total}
                onRemove={removeSelected}
                onDone={endSelect}
              />
            ) : (
              <>
                <p className="text-small text-ink-muted">{summary}</p>
                <button
                  type="button"
                  className={primaryButton}
                  disabled={rotatingIds.size > 0}
                  onClick={() => void runProcess()}
                >
                  Process notes
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-8">
          <ProcessingPanel
            status={state.status}
            wait={state.wait}
            error={state.error}
            fileCount={total}
            onCancel={cancel}
            onRetry={() => void runProcess()}
            onDismiss={session.dismissError}
            onType={() => {
              if (busy) cancel();
              session.dismissError();
              setTyping(true);
            }}
          />
        </div>
      )}

      {zoomIndex >= 0 ? (
        <PageZoom
          items={state.files}
          index={zoomIndex}
          onIndex={(i) => {
            const next = state.files[i];
            if (next) setZoomId(next.id);
          }}
          onClose={closeZoom}
          onRotate={(id) => void rotate(id)}
          rotatingIds={rotatingIds}
        />
      ) : null}

      {/* Mounted only while there is something to undo (the live line above announces it). */}
      {session.fileUndo ? (
        <UndoToast
          key={session.fileUndo.id}
          visible
          message={
            session.fileUndo.count === 1
              ? `${session.fileUndo.names[0]} removed`
              : `${session.fileUndo.count} pages removed`
          }
          onUndo={undoRemove}
          onDismiss={dismissFileUndo}
          placement="bottom-[calc(6rem+env(safe-area-inset-bottom))]"
        />
      ) : null}
    </section>
  );
}
