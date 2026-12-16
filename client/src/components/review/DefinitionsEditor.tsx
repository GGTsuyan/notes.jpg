import { LIMITS, type Definition, type Topic } from '@notes-jpg/shared';
import { fieldId } from '../../lib/issues';
import { useEditor } from './editorContext';
import { cardGrid, ItemCard } from './ItemCard';
import { AddButton, EmptyNote, ItemNumber, RowActions, TextField, TopicSelect } from './fields';

export function DefinitionsEditor({
  definitions,
  topics,
}: {
  definitions: Definition[];
  topics: Topic[];
}) {
  const { edit, newId, announce, focusField } = useEditor();

  const add = () => {
    const id = newId('d');
    edit({ type: 'addItem', collection: 'definitions', id });
    announce(`Definition ${definitions.length + 1} added`);
    focusField(fieldId.term(id));
  };

  return (
    <div>
      {definitions.length === 0 ? <EmptyNote>No definitions yet.</EmptyNote> : null}
      <ol className={cardGrid}>
        {definitions.map((d, i) => (
          <ItemCard
            key={d.id}
            itemId={d.id}
            label={`Definition ${i + 1}`}
            number={i + 1}
            title={d.term}
            preview={d.definition}
            flagged={d.term.trim() === '' || d.definition.trim() === ''}
          >
            <div className="flex items-center gap-2">
              <ItemNumber n={i + 1} />
              <TopicSelect
                id={`edit-definition-${d.id}-topic`}
                value={d.topicId}
                topics={topics}
                onChange={(topicId) => edit({ type: 'updateDefinition', id: d.id, topicId })}
              />
              <div className="ml-auto">
                <RowActions
                  name={`definition ${i + 1}`}
                  index={i}
                  count={definitions.length}
                  onMove={(delta) => {
                    edit({ type: 'moveItem', collection: 'definitions', id: d.id, delta });
                    announce(
                      `Definition moved to position ${i + 1 + delta} of ${definitions.length}`,
                    );
                  }}
                  onRemove={() => edit({ type: 'removeItem', collection: 'definitions', id: d.id })}
                  buttonIds={() => `edit-definition-${d.id}-actions`}
                />
              </div>
            </div>
            <div className="mt-2 grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-6">
              <TextField
                id={fieldId.term(d.id)}
                label="Term"
                value={d.term}
                maxLength={LIMITS.term}
                required
                onChange={(term) => edit({ type: 'updateDefinition', id: d.id, term })}
                inputClassName="text-[15px] font-medium"
              />
              <TextField
                id={fieldId.definition(d.id)}
                label="Definition"
                multiline
                value={d.definition}
                maxLength={LIMITS.mediumText}
                required
                onChange={(definition) => edit({ type: 'updateDefinition', id: d.id, definition })}
              />
            </div>
          </ItemCard>
        ))}
      </ol>
      <AddButton
        onClick={add}
        className="mt-2"
        disabledReason={
          definitions.length >= LIMITS.maxDefinitions
            ? `Up to ${LIMITS.maxDefinitions} definitions`
            : null
        }
      >
        Add definition
      </AddButton>
    </div>
  );
}
