import { LIMITS, type QuizQuestion, type Topic } from '@notes-jpg/shared';
import { fieldId } from '../../lib/issues';
import { useEditor } from './editorContext';
import { cardGrid, ItemCard } from './ItemCard';
import {
  AddButton,
  EmptyNote,
  ItemNumber,
  RowActions,
  rowActionsPlacement,
  rowWithActions,
  TextField,
  TopicSelect,
} from './fields';

export function QuizEditor({ quiz, topics }: { quiz: QuizQuestion[]; topics: Topic[] }) {
  const { edit, newId, announce, focusField } = useEditor();

  const add = () => {
    const id = newId('q');
    edit({ type: 'addItem', collection: 'quiz', id });
    announce(`Question ${quiz.length + 1} added`);
    focusField(fieldId.question(id));
  };

  return (
    <div>
      {quiz.length === 0 ? <EmptyNote>No quiz questions yet.</EmptyNote> : null}
      <ol className={cardGrid}>
        {quiz.map((q, i) => (
          <ItemCard
            key={q.id}
            itemId={q.id}
            label={`Question ${i + 1}`}
            number={i + 1}
            title={q.question}
            preview={q.choices[q.answerIndex] ? `Answer: ${q.choices[q.answerIndex]}` : undefined}
            meta={`${q.choices.length} choices`}
            flagged={q.question.trim() === '' || q.choices.some((c) => c.trim() === '')}
          >
            <div className="flex items-center gap-2">
              <ItemNumber n={i + 1} />
              <TopicSelect
                id={`edit-question-${q.id}-topic`}
                value={q.topicId}
                topics={topics}
                onChange={(topicId) => edit({ type: 'updateQuestion', id: q.id, topicId })}
              />
              <div className="ml-auto">
                <RowActions
                  name={`question ${i + 1}`}
                  index={i}
                  count={quiz.length}
                  onMove={(delta) => {
                    edit({ type: 'moveItem', collection: 'quiz', id: q.id, delta });
                    announce(`Question moved to position ${i + 1 + delta} of ${quiz.length}`);
                  }}
                  onRemove={() => edit({ type: 'removeItem', collection: 'quiz', id: q.id })}
                  buttonIds={() => `edit-question-${q.id}-actions`}
                />
              </div>
            </div>
            <TextField
              id={fieldId.question(q.id)}
              label="Question"
              multiline
              value={q.question}
              maxLength={LIMITS.mediumText}
              required
              onChange={(question) => edit({ type: 'updateQuestion', id: q.id, question })}
              inputClassName="text-ui font-medium leading-relaxed"
              className="mt-2"
            />
            <Choices question={q} number={i + 1} />
            <TextField
              id={`edit-question-${q.id}-explanation`}
              label="Explanation"
              multiline
              placeholder="Why the answer is correct (optional)"
              value={q.explanation}
              maxLength={LIMITS.mediumText}
              onChange={(explanation) => edit({ type: 'updateQuestion', id: q.id, explanation })}
              inputClassName="text-ui leading-relaxed text-ink-muted"
              className="mt-4"
            />
          </ItemCard>
        ))}
      </ol>
      <AddButton
        onClick={add}
        className="mt-2"
        disabledReason={quiz.length >= LIMITS.maxQuiz ? `Up to ${LIMITS.maxQuiz} questions` : null}
      >
        Add question
      </AddButton>
    </div>
  );
}

function Choices({ question: q, number }: { question: QuizQuestion; number: number }) {
  const { edit, announce, focusField } = useEditor();
  const count = q.choices.length;

  return (
    <fieldset className="mt-4">
      <legend className="text-micro font-medium text-ink-subtle">
        Choices <span className="font-normal">· select the correct answer</span>
      </legend>
      <ul className="mt-1 space-y-1 sm:space-y-0.5">
        {q.choices.map((choice, ci) => {
          const correct = ci === q.answerIndex;
          return (
            // Index keys: choices are plain strings without ids.
            // Phones: the choice text takes the full width (and wraps); the row buttons sit under
            // it. From `sm` up they share the row, as before.
            <li key={ci} className={rowWithActions}>
              <input
                type="radio"
                name={`answer-${q.id}`}
                checked={correct}
                onChange={() => {
                  edit({ type: 'setAnswer', questionId: q.id, index: ci });
                  announce(`Choice ${ci + 1} is now the correct answer`);
                }}
                aria-label={`Choice ${ci + 1} is correct`}
                className="mt-3 size-4 shrink-0 cursor-pointer accent-ink"
              />
              <TextField
                id={fieldId.choice(q.id, ci)}
                label={`Question ${number} choice ${ci + 1}`}
                hideLabel
                errorName="Choice"
                placeholder={`Choice ${ci + 1}`}
                multiline
                singleLine
                value={choice}
                maxLength={LIMITS.shortText}
                required
                onChange={(text) =>
                  edit({ type: 'updateChoice', questionId: q.id, index: ci, text })
                }
                inputClassName={`text-ui leading-relaxed ${correct ? 'font-medium text-ink' : 'text-ink-muted'}`}
              />
              <RowActions
                className={rowActionsPlacement}
                name={`choice ${ci + 1}`}
                index={ci}
                count={count}
                quiet
                size="sm"
                onMove={(delta) => {
                  edit({ type: 'moveChoice', questionId: q.id, index: ci, delta });
                  announce(`Choice moved to position ${ci + 1 + delta} of ${count}`);
                }}
                onRemove={() => {
                  edit({ type: 'removeChoice', questionId: q.id, index: ci });
                  if (correct)
                    announce('The correct answer was removed; choice 1 is now marked correct');
                }}
                removeDisabledReason={
                  count <= LIMITS.minChoices
                    ? `A question needs at least ${LIMITS.minChoices} choices`
                    : null
                }
                buttonIds={(index) => `${fieldId.choice(q.id, index)}-actions`}
              />
            </li>
          );
        })}
      </ul>
      <AddButton
        className="mt-1"
        onClick={() => {
          edit({ type: 'addChoice', questionId: q.id });
          focusField(fieldId.choice(q.id, count));
        }}
        disabledReason={count >= LIMITS.maxChoices ? `Up to ${LIMITS.maxChoices} choices` : null}
      >
        Add choice
      </AddButton>
    </fieldset>
  );
}
