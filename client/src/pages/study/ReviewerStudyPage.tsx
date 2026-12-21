import {
  buildReviewQueue,
  buildReviewTopics,
  resumeIndex,
  ReviewerModeSchema,
  setHideAnswers,
  type ReviewerMode,
} from '@notes-jpg/shared';
import { useMemo, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { ReviewerSession } from '../../components/study/ReviewerSession';
import { StudyLayout } from '../../components/study/StudyLayout';
import { primaryButton, secondaryButton, textLink } from '../../components/ui';
import { useSession } from '../../state/context';
import { useStudyProgress } from '../../state/progressStore';

const toggleClass =
  'btn btn-sm pointer-coarse:h-11 border border-line-strong aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-paper';

/** Reviewer: `/study/reviewer?mode=all|again`. A topic-by-topic read-through of the notes. */
export function ReviewerStudyPage() {
  const { state, restoring } = useSession();
  const data = state.studyData;
  const { progress, update, saved } = useStudyProgress(data);
  const [params, setParams] = useSearchParams();
  const topics = useMemo(() => (data ? buildReviewTopics(data) : []), [data]);
  const parsed = ReviewerModeSchema.safeParse(params.get('mode'));
  const mode: ReviewerMode = parsed.success ? parsed.data : 'all';
  // The queue and start position are fixed per visit and mode: marking a topic must not change
  // the read-through under the student. (Recomputed during render when the mode changes.)
  const begin = (m: ReviewerMode) => {
    const queue = buildReviewQueue(topics, progress, m);
    return { mode: m, queue, index: m === 'all' ? resumeIndex(queue, progress) : 0 };
  };
  const [session, setSession] = useState(() => begin(mode));
  if (session.mode !== mode) setSession(begin(mode));

  if (!data) return restoring ? null : <Navigate to="/" replace />;

  const hideAnswers = progress.reviewer?.hideAnswers ?? false;
  const toggleHide = () => update((p) => setHideAnswers(p, !(p.reviewer?.hideAnswers ?? false)));
  const chooseMode = (next: ReviewerMode) => setParams({ mode: next }, { replace: true });

  return (
    <StudyLayout
      title="Reviewer"
      notesTitle={data.title}
      aside={
        topics.length > 0 ? (
          <button
            type="button"
            aria-pressed={hideAnswers}
            className={`${toggleClass} ${hideAnswers ? '' : 'bg-surface text-ink hover:bg-sunken'}`}
            onClick={toggleHide}
          >
            Hide answers
          </button>
        ) : null
      }
    >
      {!saved ? (
        <p role="status" className="notice notice-warn mb-4">
          Progress can’t be saved in this browser right now. It lasts until you reload or close this
          page.
        </p>
      ) : null}
      {topics.length === 0 ? (
        <div className="border-t border-ink pt-5">
          <h2 className="text-heading font-semibold">Nothing to read through yet</h2>
          <p className="meta mt-1 max-w-prose">
            Topics with a summary, key points or terms show up here. Add them in Review, then come
            back.
          </p>
          <Link to="/review?section=summary" className={`${secondaryButton} mt-5`}>
            Edit the summary
          </Link>
        </div>
      ) : session.queue.length === 0 ? (
        <div className="border-t border-ink pt-5">
          <h2 className="text-heading font-semibold">Nothing marked to look at again</h2>
          <p className="meta mt-1 max-w-prose">
            Topics you mark “Look again” while reading show up here.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button type="button" className={primaryButton} onClick={() => chooseMode('all')}>
              Read all topics
            </button>
            <Link to="/study" className={`${textLink} px-2`}>
              Back to study
            </Link>
          </div>
        </div>
      ) : (
        <>
          {hideAnswers ? (
            <p className="meta mb-4 max-w-prose">
              Key points and definitions are hidden. Say each one to yourself, then show it to
              check.
            </p>
          ) : null}
          <ReviewerSession
            key={mode}
            topics={topics}
            queue={session.queue}
            startIndex={session.index}
            progress={progress}
            update={update}
            hideAnswers={hideAnswers}
            onToggleHide={toggleHide}
          />
        </>
      )}
    </StudyLayout>
  );
}
