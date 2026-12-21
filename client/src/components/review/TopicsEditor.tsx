import { LIMITS, type Topic } from '@notes-jpg/shared';
import { fieldId } from '../../lib/issues';
import { useEditor } from './editorContext';
import { cardGrid, ItemCard } from './ItemCard';
import {
  AddButton,
  EmptyNote,
  RowActions,
  rowActionsPlacement,
  rowWithActions,
  TextField,
} from './fields';

export function TopicsEditor({ topics }: { topics: Topic[] }) {
  const { edit, newId, announce, focusField } = useEditor();

  const addTopic = () => {
    const id = newId('t');
    edit({ type: 'addItem', collection: 'topics', id });
    announce(`Topic ${topics.length + 1} added`);
    focusField(fieldId.topicTitle(id));
  };

  return (
    <div>
      {topics.length === 0 ? <EmptyNote>No topics yet.</EmptyNote> : null}
      <ol className={cardGrid}>
        {topics.map((topic, i) => (
          <ItemCard
            key={topic.id}
            itemId={topic.id}
            label={`Topic ${i + 1}`}
            number={i + 1}
            title={topic.title}
            preview={topic.summary}
            meta={`${topic.keyPoints.length} key ${topic.keyPoints.length === 1 ? 'point' : 'points'}`}
            flagged={topic.title.trim() === '' || topic.keyPoints.some((p) => p.trim() === '')}
          >
            {/* Phones: the row buttons above the title, so the title keeps the full width. */}
            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <TextField
                id={fieldId.topicTitle(topic.id)}
                label={`Topic ${i + 1} title`}
                hideLabel
                errorName="Topic title"
                placeholder="Topic title"
                multiline
                singleLine
                value={topic.title}
                maxLength={LIMITS.title}
                required
                onChange={(title) => edit({ type: 'updateTopic', id: topic.id, title })}
                inputClassName="text-body font-semibold tracking-tight"
              />
              <RowActions
                className="order-first -mt-1 justify-self-end sm:order-none sm:mt-0"
                name={`topic ${i + 1}`}
                index={i}
                count={topics.length}
                onMove={(delta) => {
                  edit({ type: 'moveItem', collection: 'topics', id: topic.id, delta });
                  announce(`Topic moved to position ${i + 1 + delta} of ${topics.length}`);
                }}
                onRemove={() => edit({ type: 'removeItem', collection: 'topics', id: topic.id })}
                buttonIds={() => `edit-topic-${topic.id}-actions`}
              />
            </div>
            <TextField
              id={`edit-topic-${topic.id}-summary`}
              label="Summary"
              hideLabel
              placeholder="Summary"
              multiline
              value={topic.summary}
              maxLength={LIMITS.longText}
              onChange={(summary) => edit({ type: 'updateTopic', id: topic.id, summary })}
              inputClassName="text-ui leading-relaxed text-ink-muted"
              className="mt-2"
            />
            <KeyPoints topic={topic} />
          </ItemCard>
        ))}
      </ol>
      <AddButton
        onClick={addTopic}
        className="mt-2"
        disabledReason={
          topics.length >= LIMITS.maxTopics ? `Up to ${LIMITS.maxTopics} topics` : null
        }
      >
        Add topic
      </AddButton>
    </div>
  );
}

function KeyPoints({ topic }: { topic: Topic }) {
  const { edit, announce, focusField } = useEditor();
  const points = topic.keyPoints;

  return (
    <div className="mt-2">
      <p className="text-micro font-medium text-ink-subtle" id={`edit-topic-${topic.id}-points`}>
        Key points
      </p>
      {points.length > 0 ? (
        <ul aria-labelledby={`edit-topic-${topic.id}-points`} className="mt-1 space-y-0.5">
          {points.map((point, pi) => (
            // Index keys: key points are plain strings without ids.
            <li key={pi} className={`${rowWithActions} sm:gap-x-3`}>
              <span
                aria-hidden="true"
                className="mt-[1.05rem] size-1 shrink-0 rounded-full bg-ink-subtle"
              />
              <TextField
                id={fieldId.keyPoint(topic.id, pi)}
                label={`Key point ${pi + 1}`}
                hideLabel
                errorName="Key point"
                placeholder="Key point"
                multiline
                value={point}
                maxLength={LIMITS.mediumText}
                required
                onChange={(text) =>
                  edit({ type: 'updateKeyPoint', topicId: topic.id, index: pi, text })
                }
              />
              <RowActions
                className={rowActionsPlacement}
                name={`key point ${pi + 1}`}
                index={pi}
                count={points.length}
                quiet
                size="sm"
                onMove={(delta) => {
                  edit({ type: 'moveKeyPoint', topicId: topic.id, index: pi, delta });
                  announce(`Key point moved to position ${pi + 1 + delta} of ${points.length}`);
                }}
                buttonIds={(index) => `${fieldId.keyPoint(topic.id, index)}-actions`}
                onRemove={() => edit({ type: 'removeKeyPoint', topicId: topic.id, index: pi })}
              />
            </li>
          ))}
        </ul>
      ) : null}
      <AddButton
        className="mt-1"
        onClick={() => {
          edit({ type: 'addKeyPoint', topicId: topic.id });
          focusField(fieldId.keyPoint(topic.id, points.length));
        }}
        disabledReason={
          points.length >= LIMITS.maxKeyPoints ? `Up to ${LIMITS.maxKeyPoints} key points` : null
        }
      >
        Add key point
      </AddButton>
    </div>
  );
}
