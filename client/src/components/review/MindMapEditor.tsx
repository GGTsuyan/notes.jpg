import { LIMITS, countMindMapNodes, type MindMapNode } from '@notes-jpg/shared';
import { CornerDownRight, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { fieldId } from '../../lib/issues';
import { mindMapAbilities } from '../../state/studyEdits';
import { ICON_STROKE } from '../ui';
import { useEditor } from './editorContext';
import { AddButton, RowActions, TextField } from './fields';

const smallButton =
  'inline-flex size-8 items-center justify-center rounded-md text-ink-subtle transition-colors duration-150 hover:bg-black/[0.05] hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent';

function LimitedButton({
  label,
  tooltip,
  disabledReason,
  onClick,
  children,
}: {
  label: string;
  tooltip: string;
  disabledReason: string | null;
  onClick: () => void;
  children: ReactNode;
}) {
  // The wrapper carries the tooltip so it still shows while the button is disabled.
  return (
    <span title={disabledReason ?? tooltip} className="inline-flex">
      <button
        type="button"
        className={smallButton}
        aria-label={label}
        disabled={disabledReason !== null}
        onClick={onClick}
      >
        {children}
      </button>
    </span>
  );
}

export function MindMapEditor({ root }: { root: MindMapNode }) {
  const { edit, newId, announce, focusField } = useEditor();
  const total = countMindMapNodes(root);
  const rootAbilities = mindMapAbilities(root, root.id)!;

  const addBranch = () => {
    const id = newId('m');
    edit({ type: 'addChildNode', parentId: root.id, id });
    announce('Branch added');
    focusField(fieldId.node(id));
  };

  return (
    <div className="pt-2">
      <TextField
        id={fieldId.node(root.id)}
        label="Central idea"
        value={root.label}
        maxLength={LIMITS.label}
        required
        onChange={(label) => edit({ type: 'renameNode', nodeId: root.id, label })}
        inputClassName="text-[17px] font-semibold tracking-tight"
      />
      {root.children.length > 0 ? (
        <ul
          aria-label="Mind map branches"
          className="mt-3 ml-1.5 space-y-1 border-l border-line pl-3 sm:pl-5"
        >
          {root.children.map((child, i) => (
            <Branch
              key={child.id}
              node={child}
              root={root}
              path={`${i + 1}`}
              index={i}
              siblings={root.children.length}
            />
          ))}
        </ul>
      ) : (
        <p className="py-4 text-[14px] text-ink-subtle">No branches yet.</p>
      )}
      <AddButton onClick={addBranch} className="mt-3" disabledReason={rootAbilities.addChildReason}>
        Add branch
      </AddButton>
      <p className="mt-4 text-[12.5px] text-ink-subtle">
        {total} of {LIMITS.maxMindMapNodes} nodes · up to {LIMITS.mindMapMaxDepth} levels and{' '}
        {LIMITS.maxMindMapChildren} branches per node
      </p>
    </div>
  );
}

function Branch({
  node,
  root,
  path,
  index,
  siblings,
}: {
  node: MindMapNode;
  root: MindMapNode;
  /** Outline number, e.g. "2.1". */
  path: string;
  index: number;
  siblings: number;
}) {
  const { edit, newId, announce, focusField } = useEditor();
  const abilities = mindMapAbilities(root, node.id);
  if (!abilities) return null;

  return (
    <li>
      <div className="group/row flex flex-wrap items-start gap-x-1">
        <TextField
          id={fieldId.node(node.id)}
          label={`Branch ${path}`}
          hideLabel
          errorName="Branch label"
          placeholder="Branch label"
          value={node.label}
          maxLength={LIMITS.label}
          required
          onChange={(label) => edit({ type: 'renameNode', nodeId: node.id, label })}
          className="min-w-[10rem] flex-1 basis-40"
        />
        <div className="ml-auto flex items-center transition-opacity duration-150 pointer-fine:opacity-0 pointer-fine:group-focus-within/row:opacity-100 pointer-fine:group-hover/row:opacity-100">
          <LimitedButton
            label={`Add a branch under ${path}`}
            tooltip="Add a branch under this one"
            disabledReason={abilities.addChildReason}
            onClick={() => {
              const id = newId('m');
              edit({ type: 'addChildNode', parentId: node.id, id });
              announce(`Branch added under ${path}`);
              focusField(fieldId.node(id));
            }}
          >
            <CornerDownRight size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </LimitedButton>
          <LimitedButton
            label={`Add a branch after ${path}`}
            tooltip="Add a branch after this one"
            disabledReason={abilities.addSiblingReason}
            onClick={() => {
              const id = newId('m');
              edit({ type: 'addSiblingNode', nodeId: node.id, id });
              announce(`Branch added after ${path}`);
              focusField(fieldId.node(id));
            }}
          >
            <Plus size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          </LimitedButton>
          <RowActions
            name={`branch ${path}`}
            index={index}
            count={siblings}
            size="sm"
            onMove={(delta) => {
              edit({ type: 'moveNode', nodeId: node.id, delta });
              announce(`Branch moved to position ${index + 1 + delta} of ${siblings}`);
            }}
            onRemove={() => edit({ type: 'removeNode', nodeId: node.id })}
            buttonIds={() => `${fieldId.node(node.id)}-actions`}
          />
        </div>
      </div>
      {node.children.length > 0 ? (
        <ul
          aria-label={`Branches under ${path}`}
          className="mt-1 ml-1.5 space-y-1 border-l border-line pl-3 sm:pl-5"
        >
          {node.children.map((child, i) => (
            <Branch
              key={child.id}
              node={child}
              root={root}
              path={`${path}.${i + 1}`}
              index={i}
              siblings={node.children.length}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
