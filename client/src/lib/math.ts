import { mathmlToTree, type MathTree } from '@notes-jpg/shared';
import type temmlModule from 'temml';

/**
 * LaTeX → MathML in the browser (D94). temml (MIT, ~50 kB gzipped) is loaded on demand the
 * first time a text with math is shown, so notes without math never download it. Its output is
 * turned into an allowlisted {@link MathTree} (no `style`, no `class`) and rendered as React
 * elements: nothing is parsed as HTML, nothing breaks the `style-src 'self'` CSP and nothing
 * is fetched from the network.
 */

type Temml = typeof temmlModule;

let temml: Temml | null = null;
let loading: Promise<Temml | null> | null = null;
const listeners = new Set<() => void>();

/** The renderer if it is already loaded (synchronous). */
export function mathRenderer(): Temml | null {
  return temml;
}

/** Loads the renderer once; resolves to null if the chunk can't be loaded (offline, old build). */
export function loadMathRenderer(): Promise<Temml | null> {
  if (temml) return Promise.resolve(temml);
  loading ??= import('temml')
    .then((mod) => {
      temml = mod.default;
      listeners.forEach((fn) => fn());
      return temml;
    })
    .catch(() => {
      loading = null; // try again next time
      return null;
    });
  return loading;
}

export function onMathRendererLoaded(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const cache = new Map<string, MathTree | null>();
const CACHE_LIMIT = 1_000;

/** MathML tree for one LaTeX span, or null when it can't be rendered (shown as raw text). */
export function texToTree(renderer: Temml, tex: string, display: boolean): MathTree | null {
  const key = `${display ? 'D' : 'I'}${tex}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let tree: MathTree | null;
  try {
    tree = mathmlToTree(
      renderer.renderToString(tex, {
        displayMode: display,
        throwOnError: true,
        trust: false,
        maxExpand: 200,
        annotate: false,
      }),
    );
  } catch {
    tree = null;
  }
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, tree);
  return tree;
}
