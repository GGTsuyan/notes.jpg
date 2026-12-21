import { isStudyableQuestion, QuizModeSchema, type QuizMode } from '@notes-jpg/shared';
import { useMemo } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { QuizSession } from '../../components/study/QuizSession';
import { StudyLayout, TopicFilterNote } from '../../components/study/StudyLayout';
import { secondaryButton } from '../../components/ui';
import { useSession } from '../../state/context';
import { useStudyProgress } from '../../state/progressStore';

/** Quiz session: `/study/quiz?mode=all|incorrect`. */
export function QuizStudyPage() {
  const { state, restoring } = useSession();
  const data = state.studyData;
  const { progress, update, saved } = useStudyProgress(data);
  const [params, setParams] = useSearchParams();
  const quiz = data?.quiz;
  // `?topic=<id>` (from the Reviewer) narrows the quiz to that topic's questions.
  const topic = data?.topics.find((t) => t.id === params.get('topic'));
  const topicId = topic?.id;
  const questions = useMemo(
    () => (quiz ?? []).filter((q) => isStudyableQuestion(q) && (!topicId || q.topicId === topicId)),
    [quiz, topicId],
  );

  if (!data) return restoring ? null : <Navigate to="/" replace />;

  const parsed = QuizModeSchema.safeParse(params.get('mode'));
  const mode: QuizMode = parsed.success ? parsed.data : 'all';
  const chooseMode = (next: QuizMode) =>
    setParams(topic ? { mode: next, topic: topic.id } : { mode: next }, { replace: true });

  return (
    <StudyLayout title="Quiz" notesTitle={data.title}>
      {topic ? (
        <TopicFilterNote
          title={topic.title}
          what="questions"
          onClear={() => setParams({ mode }, { replace: true })}
        />
      ) : null}
      {!saved ? (
        <p role="status" className="notice notice-warn mb-4">
          Progress can’t be saved in this browser right now. It lasts until you reload or close this
          page.
        </p>
      ) : null}
      {questions.length === 0 ? (
        <div className="panel p-5 sm:p-6">
          <h2 className="text-heading font-semibold">No quiz questions yet</h2>
          <p className="meta mt-1">
            Add questions with at least two choices and a correct answer, then come back here.
          </p>
          <Link to="/review?section=quiz" className={`${secondaryButton} mt-5`}>
            Add questions
          </Link>
        </div>
      ) : (
        <QuizSession
          key={`${mode}-${topicId ?? 'all'}`}
          questions={questions}
          topics={data.topics}
          mode={mode}
          progress={progress}
          update={update}
          onChooseMode={chooseMode}
        />
      )}
    </StudyLayout>
  );
}
