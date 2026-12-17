import temml from 'temml';
import { mathmlToTree, mayContainMath, splitMath, type MathTree, type StudyData } from '@notes-jpg/shared';

/**
 * LaTeX → MathML for the exports (D94). temml writes native MathML (no fonts, no CSS, no
 * network); the markup is turned into an allowlisted {@link MathTree} so the study guide builds
 * it with `createElementNS` and never parses data as HTML. Malformed LaTeX gives `null` and the
 * caller shows the raw text instead.
 */

const cache = new Map<string, MathTree | null>();
const CACHE_LIMIT = 2_000;

export function texToMathTree(tex: string, display: boolean): MathTree | null {
  const key = `${display ? 'D' : 'I'}${tex}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let tree: MathTree | null;
  try {
    const markup = temml.renderToString(tex, {
      displayMode: display,
      throwOnError: true,
      trust: false,
      maxExpand: 200,
      annotate: false,
    });
    tree = mathmlToTree(markup);
  } catch {
    tree = null;
  }
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, tree);
  return tree;
}

/** One piece of a rich string in the study guide: text, or `[display 0|1, tree]`. */
export type MathPiece = string | [0 | 1, MathTree];

/**
 * Math for the exported study guide: for every string of the data that contains math, its
 * pieces keyed by {@link mathKey}. Strings without math are not listed (the guide shows them as
 * text, exactly as before). Unrenderable math stays as its raw text.
 */
export interface MathIndex {
  v: 1;
  s: Record<string, MathPiece[]>;
}

/** FNV-1a 32-bit of the UTF-16 code units + length; the guide's app computes the same key. */
export function mathKey(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${h.toString(36)}.${text.length.toString(36)}`;
}

export function mathPieces(text: string): MathPiece[] | null {
  if (!mayContainMath(text)) return null;
  const segments = splitMath(text);
  if (!segments.some((s) => s.kind === 'math')) {
    // Only escaped dollars ("\$5"): still listed so the guide shows "$5", not "\$5".
    return text.includes('\\$') ? [segments.map((s) => (s.kind === 'text' ? s.text : '')).join('')] : null;
  }
  const out: MathPiece[] = [];
  let afterDisplay = false;
  for (const seg of segments) {
    if (seg.kind === 'text') {
      // A display equation is a block: the line breaks around it are not shown twice.
      const t = afterDisplay ? seg.text.replace(/^[ \t]*\n/, '') : seg.text;
      afterDisplay = false;
      if (!t) continue;
      if (typeof out[out.length - 1] === 'string') out[out.length - 1] += t;
      else out.push(t);
      continue;
    }
    afterDisplay = false;
    const tree = texToMathTree(seg.tex, seg.display);
    if (tree && seg.display) {
      const prev = out[out.length - 1];
      if (typeof prev === 'string') {
        const trimmed = prev.replace(/\n[ \t]*$/, '');
        if (trimmed) out[out.length - 1] = trimmed;
        else out.pop();
      }
      afterDisplay = true;
    }
    if (tree) out.push([seg.display ? 1 : 0, tree]);
    else if (typeof out[out.length - 1] === 'string') out[out.length - 1] += seg.raw;
    else out.push(seg.raw);
  }
  return out;
}

/** Walks every string of the data (iteratively) and collects the math pieces. */
export function buildMathIndex(data: StudyData): MathIndex {
  const index: MathIndex = { v: 1, s: {} };
  const stack: unknown[] = [data];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === 'string') {
      const key = mathKey(v);
      if (index.s[key]) continue;
      const pieces = mathPieces(v);
      if (pieces) index.s[key] = pieces;
    } else if (Array.isArray(v)) stack.push(...v);
    else if (v && typeof v === 'object') stack.push(...Object.values(v));
  }
  return index;
}
