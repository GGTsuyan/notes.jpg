import { buildFlashcardQueue, FlashcardModeSchema, type FlashcardMode } from '@notes-jpg/shared';
import { Shuffle } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { FlashcardSession } from '../../components/study/FlashcardSession';
import { StudyLayout, TopicFilterNote } from '../../components/study/StudyLayout';
import { ICON_STROKE } from '../../components/ui';
import { useSession } from '../../state/context';
import { useStudyProgress } from '../../state/progressStore';

const MODES: Array<{ id: FlashcardMode; label: string }> = [
  { id: 'due', label: 'Due' },
  { id: 'learning', label: 'Still learning' },
  { id: 'all', label: 'All' },
];

const toggleClass =
  'btn btn-sm pointer-coarse:h-11 border border-line-strong aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-paper';

/** Flashcard session: `/study/flashcards?mode=all|learning|due`. */
export function FlashcardsStudyPage() {
  const { state, restoring } = useSession();
  const data = state.studyData;
  const { progress, update, saved } = useStudyProgress(data);
  const [params, setParams] = useSearchParams();
  // Without a mode in the link: due cards if there are any, else all. Fixed for this visit, so
  // marking cards never switches the session under the student.
  // `?topic=<id>` (from the Reviewer) narrows the session to that topic's cards.
  const topic = data?.topics.find((t) => t.id === params.get('topic'));
  const cards = data
    ? topic
      ? data.flashcards.filter((c) => c.topicId === topic.id)
      : data.flashcards
    : [];
  const [defaultMode] = useState<FlashcardMode>(() =>
    data && buildFlashcardQueue(cards, progress, 'due', new Date()).length > 0 ? 'due' : 'all',
  );
  const [shuffled, setShuffled] = useState(false);

  if (!data) return restoring ? null : <Navigate to="/" replace />;

  const parsed = FlashcardModeSchema.safeParse(params.get('mode'));
  const mode: FlashcardMode = parsed.success ? parsed.data : defaultMode;
  const now = new Date();
  const counts: Record<FlashcardMode, number> = {
    due: buildFlashcardQueue(cards, progress, 'due', now).length,
    learning: buildFlashcardQueue(cards, progress, 'learning', now).length,
    all: buildFlashcardQueue(cards, progress, 'all', now).length,
  };
  const chooseMode = (next: FlashcardMode) =>
    setParams(topic ? { mode: next, topic: topic.id } : { mode: next }, { replace: true });

  return (
    <StudyLayout title="Flashcards" notesTitle={data.title}>
      {topic ? (
        <TopicFilterNote
          title={topic.title}
          what="cards"
          onClear={() => setParams({ mode }, { replace: true })}
        />
      ) : null}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Cards to study" className="flex flex-wrap gap-2">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={m.id === mode}
              className={`${toggleClass} ${m.id === mode ? '' : 'bg-surface text-ink hover:bg-sunken'}`}
              onClick={() => chooseMode(m.id)}
            >
              {m.label} <span className="font-mono text-micro">{counts[m.id]}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={shuffled}
          className={`${toggleClass} ${shuffled ? '' : 'bg-surface text-ink hover:bg-sunken'}`}
          onClick={() => setShuffled((s) => !s)}
        >
          <Shuffle size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          Shuffle
        </button>
      </div>

      {!saved ? (
        <p role="status" className="notice notice-warn mb-4">
          Progress can’t be saved in this browser right now. It lasts until you reload or close this
          page.
        </p>
      ) : null}

      <FlashcardSession
        key={`${mode}-${shuffled ? 'shuffled' : 'ordered'}-${topic?.id ?? 'all'}`}
        cards={cards}
        topics={data.topics}
        mode={mode}
        shuffled={shuffled}
        progress={progress}
        update={update}
        onChooseMode={chooseMode}
      />
    </StudyLayout>
  );
}
