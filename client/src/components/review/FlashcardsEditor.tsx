import { LIMITS, type Flashcard, type Topic } from '@notes-jpg/shared';
import { fieldId } from '../../lib/issues';
import { useEditor } from './editorContext';
import { cardGrid, ItemCard } from './ItemCard';
import { AddButton, EmptyNote, ItemNumber, RowActions, TextField, TopicSelect } from './fields';

export function FlashcardsEditor({
  flashcards,
  topics,
}: {
  flashcards: Flashcard[];
  topics: Topic[];
}) {
  const { edit, newId, announce, focusField } = useEditor();

  const add = () => {
    const id = newId('fc');
    edit({ type: 'addItem', collection: 'flashcards', id });
    announce(`Flashcard ${flashcards.length + 1} added`);
    focusField(fieldId.front(id));
  };

  return (
    <div>
      {flashcards.length === 0 ? <EmptyNote>No flashcards yet.</EmptyNote> : null}
      <ol className={cardGrid}>
        {flashcards.map((card, i) => (
          <ItemCard
            key={card.id}
            itemId={card.id}
            label={`Flashcard ${i + 1}`}
            number={i + 1}
            title={card.front}
            preview={card.back}
            flagged={card.front.trim() === '' || card.back.trim() === ''}
          >
            <div className="flex items-center gap-2">
              <ItemNumber n={i + 1} />
              <TopicSelect
                id={`edit-card-${card.id}-topic`}
                value={card.topicId}
                topics={topics}
                onChange={(topicId) => edit({ type: 'updateFlashcard', id: card.id, topicId })}
              />
              <div className="ml-auto">
                <RowActions
                  name={`flashcard ${i + 1}`}
                  index={i}
                  count={flashcards.length}
                  onMove={(delta) => {
                    edit({ type: 'moveItem', collection: 'flashcards', id: card.id, delta });
                    announce(
                      `Flashcard moved to position ${i + 1 + delta} of ${flashcards.length}`,
                    );
                  }}
                  onRemove={() =>
                    edit({ type: 'removeItem', collection: 'flashcards', id: card.id })
                  }
                  buttonIds={() => `edit-card-${card.id}-actions`}
                />
              </div>
            </div>
            <div className="mt-2 grid gap-4 sm:grid-cols-2 sm:gap-6">
              <TextField
                id={fieldId.front(card.id)}
                label="Front"
                multiline
                value={card.front}
                maxLength={LIMITS.mediumText}
                required
                onChange={(front) => edit({ type: 'updateFlashcard', id: card.id, front })}
              />
              <TextField
                id={fieldId.back(card.id)}
                label="Back"
                multiline
                value={card.back}
                maxLength={LIMITS.mediumText}
                required
                onChange={(back) => edit({ type: 'updateFlashcard', id: card.id, back })}
                inputClassName="text-[15px] leading-relaxed text-ink-muted"
              />
            </div>
          </ItemCard>
        ))}
      </ol>
      <AddButton
        onClick={add}
        className="mt-2"
        disabledReason={
          flashcards.length >= LIMITS.maxFlashcards
            ? `Up to ${LIMITS.maxFlashcards} flashcards`
            : null
        }
      >
        Add flashcard
      </AddButton>
    </div>
  );
}
