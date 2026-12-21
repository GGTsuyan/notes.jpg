import { countMindMapNodes, mathToPlainText, type MindMapNode } from '@notes-jpg/shared';
import { Maximize, Minus, Plus, RotateCcw } from 'lucide-react';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  collapseBeyond,
  findNode,
  fitView,
  layoutMindMap,
  NODE_H,
  NODE_W,
  panView,
  pathTo,
  truncateLabel,
  zoomView,
  type ViewBox,
} from '../../lib/mindMapLayout';
import { MathText } from '../MathText';
import { ICON_STROKE, iconButton, smallGhostButton, smallSecondaryButton } from '../ui';

/** Maps with more nodes than this open with deep branches folded. */
const LARGE_MAP = 40;

/**
 * A label as one line of readable text. SVG text and aria-labels can't show MathML, so math is
 * shown as Unicode ("2ⁿᵈ intercostal space", not "$2^{\text{nd}}$ intercostal space").
 */
function plainLabel(label: string): string {
  return mathToPlainText(label).replace(/\s+/g, ' ').trim();
}

/**
 * Interactive, read-only mind map (the outline editor stays the place to edit). SVG with a
 * viewBox for zoom and pan — no inline styles (CSP) and no graph library. Mouse: drag to pan,
 * wheel to zoom. Touch: drag to pan, pinch to zoom. Keyboard: Tab through concepts, Enter selects,
 * Space folds; on the canvas, arrows pan and +/- zoom.
 */
export function MindMapView({
  root,
  onEdit,
}: {
  root: MindMapNode;
  /** Open the outline editor at this node. */
  onEdit: (nodeId: string) => void;
}) {
  const total = useMemo(() => countMindMapNodes(root), [root]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() =>
    total > LARGE_MAP ? collapseBeyond(root, 2) : new Set(),
  );
  const layout = useMemo(() => layoutMindMap(root, collapsed), [root, collapsed]);
  const [selected, setSelected] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 480 });
  const [view, setView] = useState<ViewBox | null>(null);
  const shown = view ?? fitView(layout, size.w / size.h);

  useEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => {
      if (e && e.contentRect.width > 0)
        setSize({ w: e.contentRect.width, h: e.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(() => setView(null), []);
  const zoom = (factor: number, fx = 0.5, fy = 0.5) =>
    setView(zoomView(shown, factor, size.w, fx, fy));

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Pointer pan + pinch (two pointers).
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  const moved = useRef(false);
  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = false;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = Math.hypot(a!.x - b!.x, a!.y - b!.y);
    }
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const next = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, next);
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      if (d > 0) setView(zoomView(shown, d / pinch.current, size.w));
      pinch.current = d;
      moved.current = true;
      return;
    }
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    if (!moved.current && Math.hypot(dx, dy) < 3) return;
    if (!moved.current) svgRef.current?.setPointerCapture?.(e.pointerId);
    moved.current = true;
    setView(panView(shown, dx, dy, size.w));
  };
  const onPointerEnd = (e: ReactPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  // Wheel zoom needs a non-passive listener to stop the page from scrolling.
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  useEffect(() => {
    wheelRef.current = (e: WheelEvent) => {
      const el = svgRef.current;
      if (!el) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const fx = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      const fy = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
      setView(zoomView(shown, e.deltaY < 0 ? 1.15 : 1 / 1.15, size.w, fx, fy));
    };
  });
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
  }, []);

  const onCanvasKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.target !== e.currentTarget) return;
    const step = 60;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const m = moves[e.key];
    if (m) {
      e.preventDefault();
      setView(panView(shown, m[0], m[1], size.w));
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      zoom(1.25);
    } else if (e.key === '-') {
      e.preventDefault();
      zoom(1 / 1.25);
    } else if (e.key === '0') {
      e.preventDefault();
      fit();
    }
  };

  const selectedNode = selected ? findNode(root, selected) : null;
  const scalePct = Math.round((size.w / shown.w) * 100);

  return (
    <div className="pt-2">
      <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="Map view">
        <button
          type="button"
          className={iconButton}
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => zoom(1 / 1.25)}
        >
          <Minus size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
        <span className="w-12 text-center font-mono text-micro text-ink-subtle tabular-nums">
          {scalePct}%
        </span>
        <button
          type="button"
          className={iconButton}
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => zoom(1.25)}
        >
          <Plus size={16} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
        <button type="button" className={smallGhostButton} onClick={fit}>
          <Maximize size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          Fit
        </button>
        <button
          type="button"
          className={smallGhostButton}
          onClick={() => {
            setCollapsed(total > LARGE_MAP ? collapseBeyond(root, 2) : new Set());
            setSelected(null);
            fit();
          }}
        >
          <RotateCcw size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
          Reset
        </button>
        <span className="ml-auto flex gap-1">
          <button
            type="button"
            className={smallGhostButton}
            onClick={() => setCollapsed(new Set())}
          >
            Expand all
          </button>
          <button
            type="button"
            className={smallGhostButton}
            onClick={() => setCollapsed(collapseBeyond(root, 1))}
          >
            Collapse all
          </button>
        </span>
      </div>

      <svg
        ref={svgRef}
        role="group"
        aria-label={`Mind map, ${total} concepts. Drag or use arrow keys to move, plus and minus to zoom.`}
        tabIndex={0}
        viewBox={`${shown.x} ${shown.y} ${shown.w} ${shown.h}`}
        preserveAspectRatio="xMidYMid meet"
        className="mt-2 block h-[60vh] max-h-[34rem] min-h-[18rem] w-full touch-none rounded-lg border border-line bg-surface select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onCanvasKey}
      >
        {layout.edges.map(({ from, to }) => {
          const x1 = from.x + NODE_W;
          const y1 = from.y + NODE_H / 2;
          const x2 = to.x;
          const y2 = to.y + NODE_H / 2;
          const mx = (x1 + x2) / 2;
          return (
            <path
              key={`${from.id}-${to.id}`}
              d={`M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`}
              className="fill-none stroke-line-strong"
              strokeWidth={1.25}
            />
          );
        })}
        {layout.nodes.map((n) => {
          const isSel = n.id === selected;
          const label = plainLabel(n.label);
          return (
            <g
              key={n.id}
              transform={`translate(${n.x} ${n.y})`}
              role="button"
              tabIndex={0}
              aria-label={`${label}${n.childCount > 0 ? `, ${n.childCount} ${n.childCount === 1 ? 'branch' : 'branches'}${n.collapsed ? ', folded' : ''}` : ''}`}
              aria-pressed={isSel}
              className="cursor-pointer outline-none [&:focus-visible>rect]:stroke-ink [&:focus-visible>rect]:stroke-2"
              onClick={() => {
                if (moved.current) return;
                setSelected(n.id);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setSelected(n.id);
                } else if (e.key === ' ' && n.childCount > 0) {
                  e.preventDefault();
                  toggle(n.id);
                }
              }}
            >
              <rect
                width={NODE_W}
                height={NODE_H}
                rx={8}
                className={
                  isSel
                    ? 'fill-ink stroke-ink'
                    : n.depth === 0
                      ? 'fill-sunken stroke-ink'
                      : 'fill-surface stroke-line-strong'
                }
                strokeWidth={1}
              />
              <text
                x={12}
                y={NODE_H / 2}
                dominantBaseline="central"
                className={`text-[13px] ${isSel ? 'fill-paper' : 'fill-ink'} ${n.depth === 0 ? 'font-semibold' : ''}`}
              >
                {truncateLabel(label, n.childCount > 0 ? 22 : 26)}
                <title>{label}</title>
              </text>
              {n.childCount > 0 ? (
                <g
                  transform={`translate(${NODE_W - 18} ${NODE_H / 2})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!moved.current) toggle(n.id);
                  }}
                  aria-hidden="true"
                >
                  <circle r={11} className="fill-transparent" />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    className={`font-mono text-[11px] ${isSel ? 'fill-paper' : 'fill-ink-subtle'}`}
                  >
                    {n.collapsed ? `+${n.childCount}` : '−'}
                  </text>
                </g>
              ) : null}
            </g>
          );
        })}
      </svg>
      <p className="mt-2 text-micro text-ink-subtle">
        Drag to move, scroll or pinch to zoom. Select a concept for details; Space folds a branch.
      </p>

      <div className="mt-3 min-h-[4.5rem]" aria-live="polite">
        {selectedNode ? (
          <div className="panel p-4">
            <p className="text-micro text-ink-subtle">
              {pathTo(root, selectedNode.id)
                .slice(0, -1)
                .map((step, i) => (
                  <Fragment key={i}>
                    {i > 0 ? ' › ' : null}
                    <MathText text={step} />
                  </Fragment>
                ))}
              {selectedNode.id === root.id ? 'Central idea' : null}
            </p>
            <p className="mt-1 text-heading font-semibold break-words">
              <MathText text={selectedNode.label} />
            </p>
            {selectedNode.children.length > 0 ? (
              <ul className="mt-2 list-disc space-y-0.5 pl-5 text-small text-ink-muted">
                {selectedNode.children.map((c) => (
                  <li key={c.id} className="break-words">
                    <MathText text={c.label} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-small text-ink-subtle">No branches under this concept.</p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {selectedNode.children.length > 0 ? (
                <button
                  type="button"
                  className={smallSecondaryButton}
                  onClick={() => toggle(selectedNode.id)}
                >
                  {collapsed.has(selectedNode.id) ? 'Expand branch' : 'Fold branch'}
                </button>
              ) : null}
              <button
                type="button"
                className={smallGhostButton}
                onClick={() => onEdit(selectedNode.id)}
              >
                Edit in outline
              </button>
            </div>
          </div>
        ) : (
          <p className="text-small text-ink-subtle">Select a concept to see its details.</p>
        )}
      </div>
    </div>
  );
}
