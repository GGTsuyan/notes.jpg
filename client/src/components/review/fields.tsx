import type { Topic } from '@notes-jpg/shared';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MathPreview } from '../MathText';
import { ICON_STROKE } from '../ui';
import { useEditor } from './editorContext';

const supportsFieldSizing =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    ? CSS.supports('field-sizing', 'content')
    : false;

interface TextFieldProps {
  id: string;
  label: string;
  /** Visually hide the label (still read by screen readers). */
  hideLabel?: boolean;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  /**
   * Required fields show "… can't be empty" once the student has edited them (or when issues are
   * revealed). Not on blur: a message appearing on blur shifts the layout under the pointer and
   * can swallow the click that caused the blur.
   */
  required?: boolean;
  multiline?: boolean;
  /** A multiline box that wraps long text but never takes a line break (the document title). */
  singleLine?: boolean;
  placeholder?: string;
  /** Name used in the "… can't be empty" message (defaults to the label). */
  errorName?: string;
  /** `quiet`: the underline only appears on hover/focus (used for the big document title). */
  variant?: 'line' | 'quiet';
  /** Extra classes for the input itself (font size/weight). */
  inputClassName?: string;
  className?: string;
}

export function TextField({
  id,
  label,
  hideLabel = false,
  value,
  onChange,
  maxLength,
  required = false,
  multiline = false,
  singleLine = false,
  placeholder,
  errorName,
  variant = 'line',
  inputClassName = 'text-ui leading-relaxed',
  className = '',
}: TextFieldProps) {
  const { revealIssues } = useEditor();
  const [edited, setEdited] = useState(false);
  const empty = required && value.trim() === '';
  const showError = empty && (edited || revealIssues);
  const errorId = `${id}-error`;
  const ref = useRef<HTMLTextAreaElement>(null);

  // Auto-grow textareas where `field-sizing: content` isn't supported.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!multiline || supportsFieldSizing || !el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight + 1}px`;
  }, [value, multiline]);

  const common = {
    id,
    value,
    maxLength,
    placeholder,
    'aria-invalid': showError || undefined,
    'aria-describedby': showError ? errorId : undefined,
    className: `field ${variant === 'quiet' ? 'field-quiet' : ''} ${inputClassName}`,
  };

  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'label block'}>
        {label}
      </label>
      {multiline ? (
        <textarea
          ref={ref}
          rows={1}
          {...common}
          onKeyDown={singleLine ? (e) => e.key === 'Enter' && e.preventDefault() : undefined}
          onChange={(e) => {
            setEdited(true);
            onChange(singleLine ? e.target.value.replace(/\s*\n+\s*/g, ' ') : e.target.value);
          }}
          className={`${common.className} resize-none overflow-hidden [field-sizing:content]`}
        />
      ) : (
        <input
          type="text"
          {...common}
          onChange={(e) => {
            setEdited(true);
            onChange(e.target.value);
          }}
        />
      )}
      {variant === 'line' ? <MathPreview text={value} id={`${id}-math`} /> : null}
      {showError ? (
        <p id={errorId} className="mt-1 text-small text-danger">
          {errorName ?? label} can’t be empty.
        </p>
      ) : null}
    </div>
  );
}

interface RowActionsProps {
  /** Used in accessible names, e.g. "flashcard 2" → "Move flashcard 2 up". */
  name: string;
  index: number;
  count: number;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  /** When set, removing is disabled and this is the tooltip. */
  removeDisabledReason?: string | null;
  /** Nested rows: on devices with a mouse, only show the buttons on hover/focus. */
  quiet?: boolean;
  size?: 'md' | 'sm';
  /**
   * DOM id prefix of this row's buttons at a given index. After a move, focus goes to the moved
   * row's button (or the opposite one at the ends) so repeated keyboard moves keep working.
   */
  buttonIds: (index: number) => string;
}

export function RowActions({
  name,
  index,
  count,
  onMove,
  onRemove,
  removeDisabledReason = null,
  quiet = false,
  size = 'md',
  buttonIds,
}: RowActionsProps) {
  const { focusField } = useEditor();
  const moveBy = (delta: -1 | 1) => {
    onMove(delta);
    const to = index + delta;
    const atEdge = delta === -1 ? to === 0 : to === count - 1;
    const dir = (delta === -1) !== atEdge ? 'up' : 'down';
    focusField(`${buttonIds(to)}-${dir}`);
  };
  const btn = `btn-icon text-ink-subtle ${size === 'sm' ? 'size-8 pointer-coarse:size-11' : ''}`;
  const iconSize = size === 'sm' ? 15 : 16;
  return (
    <div
      className={`flex shrink-0 items-center ${
        quiet
          ? 'transition-opacity duration-150 pointer-fine:opacity-0 pointer-fine:group-focus-within/row:opacity-100 pointer-fine:group-hover/row:opacity-100'
          : ''
      }`}
    >
      <button
        type="button"
        className={btn}
        id={`${buttonIds(index)}-up`}
        onClick={() => moveBy(-1)}
        disabled={index === 0}
        aria-label={`Move ${name} up`}
        title="Move up"
      >
        <ArrowUp size={iconSize} strokeWidth={ICON_STROKE} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={btn}
        id={`${buttonIds(index)}-down`}
        onClick={() => moveBy(1)}
        disabled={index >= count - 1}
        aria-label={`Move ${name} down`}
        title="Move down"
      >
        <ArrowDown size={iconSize} strokeWidth={ICON_STROKE} aria-hidden="true" />
      </button>
      <span title={removeDisabledReason ?? 'Remove'} className="inline-flex">
        <button
          type="button"
          className={btn}
          onClick={onRemove}
          disabled={removeDisabledReason !== null}
          aria-label={`Remove ${name}`}
        >
          <X size={iconSize} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
      </span>
    </div>
  );
}

interface AddButtonProps {
  children: ReactNode;
  onClick: () => void;
  /** When set, the button is disabled and the reason is shown next to it. */
  disabledReason?: string | null;
  className?: string;
}

export function AddButton({
  children,
  onClick,
  disabledReason = null,
  className = '',
}: AddButtonProps) {
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${className}`}>
      <button
        type="button"
        onClick={onClick}
        disabled={disabledReason !== null}
        className="btn btn-ghost btn-sm -ml-3"
      >
        <Plus size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
        {children}
      </button>
      {disabledReason ? <span className="text-small text-ink-subtle">{disabledReason}</span> : null}
    </div>
  );
}

interface TopicSelectProps {
  id: string;
  value: string | undefined;
  topics: readonly Topic[];
  onChange: (topicId: string | null) => void;
}

/** Links an item to a topic ("No topic" unlinks). */
export function TopicSelect({ id, value, topics, onChange }: TopicSelectProps) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-small text-ink-subtle">
      <label htmlFor={id}>Topic</label>
      <select
        id={id}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        className="select max-w-[11rem] sm:max-w-[16rem]"
      >
        <option value="">None</option>
        {topics.map((t, i) => (
          <option key={t.id} value={t.id}>
            {t.title.trim() || `Untitled topic ${i + 1}`}
          </option>
        ))}
      </select>
    </div>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="py-10 text-center text-ui text-ink-subtle">{children}</p>;
}

/** Small index number shown at the start of a list item. */
export function ItemNumber({ n }: { n: number }) {
  return (
    <span className="w-6 shrink-0 font-mono text-micro text-ink-subtle tabular-nums">
      {String(n).padStart(2, '0')}
    </span>
  );
}
