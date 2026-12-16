import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { AddFilesTile } from '../components/AddFilesTile';
import { ErrorList } from '../components/ErrorList';
import { PageTile } from '../components/PageTile';
import { ProcessingPanel } from '../components/ProcessingPanel';
import { primaryButton } from '../components/ui';
import { validateFiles } from '../lib/validation';
import { useSession } from '../state/context';

export function PreviewPage() {
  const session = useSession();
  const { state, limits } = session;
  const navigate = useNavigate();
  const [errors, setErrors] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  if (state.files.length === 0) return <Navigate to="/" replace />;

  const busy = state.status === 'uploading' || state.status === 'processing';
  const total = state.files.length;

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

  const addMore = (incoming: File[]) => {
    const { accepted, errors: problems } = validateFiles(
      incoming,
      state.files.map((f) => f.file),
      limits,
    );
    session.addFiles(accepted);
    setErrors(problems);
    if (accepted.length > 0) {
      setAnnouncement(`${accepted.length} ${accepted.length === 1 ? 'file' : 'files'} added.`);
    }
  };

  const runProcess = async () => {
    const ok = await session.process();
    if (ok) navigate('/review');
  };

  const pdfPagesKnown = state.files.every((f) => f.kind === 'image' || f.pageCount !== undefined);
  const pageTotal = state.files.reduce(
    (n, f) => n + (f.kind === 'pdf' ? (f.pageCount ?? 0) : 1),
    0,
  );
  const summary =
    `${total} ${total === 1 ? 'file' : 'files'}` +
    (pdfPagesKnown ? ` · ${pageTotal} ${pageTotal === 1 ? 'page' : 'pages'}` : '');

  const endDrag = () => {
    setDragId(null);
    setOverIndex(null);
  };

  return (
    <section className="mx-auto w-full max-w-4xl pt-1 pb-24 sm:pt-4">
      <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Preview pages</h1>
      <p className="mt-1 text-[14px] text-ink-muted">
        Pages are read in this order. Drag to reorder, or use the arrows.
      </p>

      <ol
        aria-label="Pages"
        className="mt-5 grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4 sm:gap-x-5 md:grid-cols-5"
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
            onPageCount={session.setPageCount}
            onDragStart={setDragId}
            onDragOverTile={setOverIndex}
            onDropOnTile={(index) => {
              if (dragId) move(dragId, index);
              endDrag();
            }}
            onDragEnd={endDrag}
          />
        ))}
        <AddFilesTile onFiles={addMore} disabled={busy} remaining={limits.maxFiles - total} />
      </ol>

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <ErrorList errors={errors} className="mt-6" />

      {state.status === 'idle' ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-paper/90 backdrop-blur supports-[backdrop-filter]:bg-paper/75">
          <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 px-5 py-2.5 sm:px-8">
            <p className="text-[13px] text-ink-muted">{summary}</p>
            <button
              type="button"
              className={`${primaryButton} h-10`}
              onClick={() => void runProcess()}
            >
              Process notes
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <ProcessingPanel
            status={state.status}
            error={state.error}
            fileCount={total}
            onCancel={session.cancelProcessing}
            onRetry={() => void runProcess()}
            onDismiss={session.dismissError}
          />
        </div>
      )}
    </section>
  );
}
