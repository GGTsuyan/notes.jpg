import type { MindMapNode } from '@notes-jpg/shared';

/**
 * Pure layout for the interactive mind map: a left-to-right tree where each visible leaf gets its
 * own row and a parent sits centred on its children. Collapsed nodes hide their subtree.
 */

export const NODE_W = 184;
export const NODE_H = 34;
export const COL_GAP = 56;
export const ROW_GAP = 12;

export interface LaidOutNode {
  id: string;
  label: string;
  depth: number;
  x: number;
  y: number;
  parentId: string | null;
  childCount: number;
  collapsed: boolean;
}

export interface MindMapLayout {
  nodes: LaidOutNode[];
  edges: Array<{ from: LaidOutNode; to: LaidOutNode }>;
  width: number;
  height: number;
}

export function layoutMindMap(root: MindMapNode, collapsed: ReadonlySet<string>): MindMapLayout {
  const nodes: LaidOutNode[] = [];
  const edges: MindMapLayout['edges'] = [];
  let row = 0;

  // Depth is at most 5 (schema), so recursion is bounded.
  const place = (node: MindMapNode, depth: number, parent: LaidOutNode | null): LaidOutNode => {
    const isCollapsed = collapsed.has(node.id) && node.children.length > 0;
    const laid: LaidOutNode = {
      id: node.id,
      label: node.label,
      depth,
      x: depth * (NODE_W + COL_GAP),
      y: 0,
      parentId: parent?.id ?? null,
      childCount: node.children.length,
      collapsed: isCollapsed,
    };
    nodes.push(laid);
    if (isCollapsed || node.children.length === 0) {
      laid.y = row * (NODE_H + ROW_GAP);
      row += 1;
    } else {
      const kids = node.children.map((c) => place(c, depth + 1, laid));
      laid.y = (kids[0]!.y + kids[kids.length - 1]!.y) / 2;
      for (const k of kids) edges.push({ from: laid, to: k });
    }
    return laid;
  };
  place(root, 0, null);

  const maxDepth = nodes.reduce((m, n) => Math.max(m, n.depth), 0);
  return {
    nodes,
    edges,
    width: (maxDepth + 1) * NODE_W + maxDepth * COL_GAP,
    height: Math.max(NODE_H, row * (NODE_H + ROW_GAP) - ROW_GAP),
  };
}

/** Ids of nodes deeper than `depth` that have children: a calm first view for big maps. */
export function collapseBeyond(root: MindMapNode, depth: number): Set<string> {
  const out = new Set<string>();
  const stack: Array<[MindMapNode, number]> = [[root, 0]];
  while (stack.length > 0) {
    const [node, d] = stack.pop()!;
    if (d >= depth && node.children.length > 0) out.add(node.id);
    for (const c of node.children) stack.push([c, d + 1]);
  }
  return out;
}

/** Labels from the root down to `id` (empty when not found). */
export function pathTo(root: MindMapNode, id: string): string[] {
  const walk = (node: MindMapNode, trail: string[]): string[] | null => {
    const here = [...trail, node.label];
    if (node.id === id) return here;
    for (const c of node.children) {
      const found = walk(c, here);
      if (found) return found;
    }
    return null;
  };
  return walk(root, []) ?? [];
}

export function findNode(root: MindMapNode, id: string): MindMapNode | null {
  const stack = [root];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.id === id) return n;
    stack.push(...n.children);
  }
  return null;
}

export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const MIN_SCALE = 0.25;
export const MAX_SCALE = 3;

/** Fits the whole layout (with padding) in a viewport of the given aspect ratio. */
export function fitView(layout: MindMapLayout, aspect: number, pad = 24): ViewBox {
  const w = layout.width + pad * 2;
  const h = layout.height + pad * 2;
  const a = aspect > 0 ? aspect : 1.6;
  if (w / h > a) {
    const vh = w / a;
    return { x: -pad, y: -pad - (vh - h) / 2, w, h: vh };
  }
  const vw = h * a;
  return { x: -pad - (vw - w) / 2, y: -pad, w: vw, h };
}

/**
 * Zooms by `factor` (>1 zooms in) around a point given as fractions of the viewport (0..1), keeping
 * the visible scale between MIN_SCALE and MAX_SCALE relative to `pxWidth`.
 */
export function zoomView(
  view: ViewBox,
  factor: number,
  pxWidth: number,
  fx = 0.5,
  fy = 0.5,
): ViewBox {
  const minW = pxWidth / MAX_SCALE;
  const maxW = pxWidth / MIN_SCALE;
  const w = Math.min(maxW, Math.max(minW, view.w / factor));
  const k = w / view.w;
  const h = view.h * k;
  return { x: view.x + (view.w - w) * fx, y: view.y + (view.h - h) * fy, w, h };
}

export function panView(view: ViewBox, dxPx: number, dyPx: number, pxWidth: number): ViewBox {
  const unit = pxWidth > 0 ? view.w / pxWidth : 1;
  return { ...view, x: view.x - dxPx * unit, y: view.y - dyPx * unit };
}

export function truncateLabel(label: string, max = 26): string {
  return label.length > max ? `${label.slice(0, max - 1).trimEnd()}…` : label;
}
