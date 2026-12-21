/**
 * MathML as plain data (D94).
 *
 * The MathML library (temml) returns markup as a string. Neither the app nor the exported study
 * guide ever parses data as HTML, so that string is turned into a small JSON tree here, keeping
 * only MathML Core elements and presentational attributes from an allowlist (no `style`, `class`,
 * `href`, event handlers or namespaces). The tree is then built with `createElementNS` (study
 * guide) or React elements (app). Works under `style-src 'self'` and offline.
 */

/** `[tag, attributes, ...children]`; a string child is text. */
export interface MathTree extends Array<string | Record<string, string> | MathTree> {
  0: string;
  1: Record<string, string>;
}

export const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';

export const MATHML_TAGS: ReadonlySet<string> = new Set([
  'math',
  'mrow',
  'mi',
  'mn',
  'mo',
  'ms',
  'mtext',
  'mspace',
  'mfrac',
  'msqrt',
  'mroot',
  'msub',
  'msup',
  'msubsup',
  'munder',
  'mover',
  'munderover',
  'mmultiscripts',
  'mprescripts',
  'none',
  'mtable',
  'mtr',
  'mtd',
  'mpadded',
  'mphantom',
  'mstyle',
  'menclose',
  'merror',
  'semantics',
]);

export const MATHML_ATTRS: ReadonlySet<string> = new Set([
  'display',
  'displaystyle',
  'scriptlevel',
  'mathvariant',
  'fence',
  'form',
  'stretchy',
  'separator',
  'lspace',
  'rspace',
  'movablelimits',
  'accent',
  'accentunder',
  'largeop',
  'symmetric',
  'minsize',
  'maxsize',
  'width',
  'height',
  'depth',
  'voffset',
  'linethickness',
  'columnalign',
  'rowalign',
  'columnspacing',
  'rowspacing',
  'columnlines',
  'rowlines',
  'frame',
  'notation',
  'columnspan',
  'rowspan',
  'mathsize',
]);

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }
    return ENTITIES[e] ?? m;
  });
}

const MAX_NODES = 5_000;
const MAX_DEPTH = 64;

/**
 * Parses the MathML string a renderer produced into a {@link MathTree}. Unknown elements are
 * unwrapped (their children kept), `annotation` elements dropped. Returns null when the markup
 * isn't a single `<math>` element or exceeds the size/depth limits.
 */
export function mathmlToTree(markup: string): MathTree | null {
  const tokens = markup.match(/<\/?[a-zA-Z][^>]*>|[^<]+/g);
  if (!tokens) return null;
  const root: MathTree = ['#root', {}];
  const stack: MathTree[] = [root];
  let skipDepth = 0; // inside <annotation>
  let count = 0;
  for (const tok of tokens) {
    if (++count > MAX_NODES) return null;
    if (tok[0] !== '<') {
      if (skipDepth === 0 && tok) stack[stack.length - 1]!.push(decode(tok));
      continue;
    }
    const closing = tok[1] === '/';
    const m = /^<\/?([a-zA-Z][\w:-]*)/.exec(tok);
    if (!m) continue;
    const tag = m[1]!.toLowerCase();
    const selfClosing = /\/\s*>$/.test(tok);
    if (tag === 'annotation' || tag === 'annotation-xml') {
      if (closing) skipDepth = Math.max(0, skipDepth - 1);
      else if (!selfClosing) skipDepth++;
      continue;
    }
    if (skipDepth > 0) continue;
    const allowed = MATHML_TAGS.has(tag);
    if (closing) {
      if (!allowed) continue;
      // Pop to the matching element (tolerates sloppy nesting).
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k]![0] === tag) {
          stack.length = k;
          break;
        }
      }
      continue;
    }
    if (!allowed) continue; // unwrap: children are added to the current parent
    const attrs: Record<string, string> = {};
    for (const a of tok.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*"([^"]*)"/g)) {
      const name = a[1]!.toLowerCase();
      if (MATHML_ATTRS.has(name)) attrs[name] = decode(a[2]!).slice(0, 64);
    }
    const node: MathTree = [tag, attrs];
    stack[stack.length - 1]!.push(node);
    if (!selfClosing) {
      if (stack.length > MAX_DEPTH) return null;
      stack.push(node);
    }
  }
  const children = root.slice(2) as Array<MathTree | string>;
  const math = children.find((c): c is MathTree => typeof c !== 'string' && c[0] === 'math');
  if (!math) return null;
  // Semantics is only a wrapper for the annotation we dropped.
  const inner = math.slice(2) as Array<MathTree | string>;
  if (inner.length === 1 && typeof inner[0] !== 'string' && inner[0]![0] === 'semantics') {
    return [math[0], math[1], ...(inner[0]!.slice(2) as Array<MathTree | string>)];
  }
  return math;
}

/** Checks an untrusted value is a well-formed, allowlisted MathTree (study guide input). */
export function isMathTree(value: unknown, depth = 0): value is MathTree {
  if (!Array.isArray(value) || value.length < 2 || depth > MAX_DEPTH) return false;
  const [tag, attrs, ...children] = value as unknown[];
  if (typeof tag !== 'string' || !MATHML_TAGS.has(tag)) return false;
  if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) return false;
  for (const [k, v] of Object.entries(attrs)) {
    if (!MATHML_ATTRS.has(k) || typeof v !== 'string') return false;
  }
  return children.every((c) => typeof c === 'string' || isMathTree(c, depth + 1));
}

/** Text content of a tree (for accessible fallbacks and tests). */
export function mathTreeText(tree: MathTree | string): string {
  if (typeof tree === 'string') return tree;
  return (tree.slice(2) as Array<MathTree | string>).map(mathTreeText).join('');
}
