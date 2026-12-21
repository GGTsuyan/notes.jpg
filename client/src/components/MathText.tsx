import {
  latexToUnicode,
  mayContainMath,
  splitMath,
  type MathSegment,
  type MathTree,
} from '@notes-jpg/shared';
import { createElement, Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { loadMathRenderer, mathRenderer, onMathRendererLoaded, texToTree } from '../lib/math';

/** Re-renders once the math renderer has loaded (if `needed`). */
function useMathRenderer(needed: boolean) {
  const [renderer, setRenderer] = useState(mathRenderer);
  useEffect(() => {
    if (!needed || renderer) return;
    const off = onMathRendererLoaded(() => setRenderer(mathRenderer()));
    void loadMathRenderer();
    return off;
  }, [needed, renderer]);
  return renderer;
}

function treeToReact(tree: MathTree | string, key: number): ReactNode {
  if (typeof tree === 'string') return tree;
  const [tag, attrs, ...children] = tree;
  return createElement(
    tag,
    { key, ...attrs },
    ...(children as Array<MathTree | string>).map((c, i) => treeToReact(c, i)),
  );
}

/** Segments of a text, or null when it has no math (render the plain string). */
function useMathSegments(text: string): MathSegment[] | null {
  return useMemo(() => {
    if (!mayContainMath(text)) return null;
    const segments = splitMath(text);
    return segments.some((s) => s.kind === 'math') || text.includes('\\$') ? segments : null;
  }, [text]);
}

interface MathTextProps {
  text: string;
}

/**
 * Text with `$…$` / `$$…$$` math rendered as MathML. Text without math renders as the plain
 * string, exactly as before. Until the renderer has loaded (or when its chunk can't be loaded,
 * e.g. offline or after a redeploy) the math is shown as readable Unicode ("2ⁿᵈ", "½mv²"), never
 * as LaTeX source; LaTeX the renderer can't read is shown as its raw source.
 */
export function MathText({ text }: MathTextProps) {
  const segments = useMathSegments(text);
  const renderer = useMathRenderer(segments !== null && segments.some((s) => s.kind === 'math'));
  if (!segments) return <>{text}</>;
  const trees = segments.map((seg) =>
    seg.kind === 'math' && renderer ? texToTree(renderer, seg.tex, seg.display) : null,
  );
  // A rendered display equation is a block: the line breaks around it are not shown twice.
  const isBlock = (i: number) => {
    const seg = segments[i];
    return seg?.kind === 'math' && seg.display && trees[i] !== null;
  };
  return (
    <>
      {segments.map((seg, i) => {
        if (seg.kind === 'text') {
          let t = seg.text;
          if (isBlock(i - 1)) t = t.replace(/^[ \t]*\n/, '');
          if (isBlock(i + 1)) t = t.replace(/\n[ \t]*$/, '');
          return <Fragment key={i}>{t}</Fragment>;
        }
        const tree = trees[i];
        if (!tree) {
          const shown = renderer ? seg.raw : latexToUnicode(seg.tex, { display: seg.display });
          return <Fragment key={i}>{shown}</Fragment>;
        }
        return (
          <span key={i} className={seg.display ? 'math math-display' : 'math'}>
            {treeToReact(tree, 0)}
          </span>
        );
      })}
    </>
  );
}

/** Live rendered preview under a field whose raw text contains math. */
export function MathPreview({ text, id }: { text: string; id?: string }) {
  const segments = useMathSegments(text);
  if (!segments || !segments.some((s) => s.kind === 'math')) return null;
  return (
    <div
      id={id}
      className="math-preview mt-1.5 rounded-md border border-line bg-sunken px-3 py-2 text-ui leading-relaxed whitespace-pre-wrap text-ink"
    >
      <span className="mb-1 block font-mono text-micro tracking-wide text-ink-subtle uppercase">
        Preview
      </span>
      <MathText text={text} />
    </div>
  );
}
