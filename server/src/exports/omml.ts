import {
  BuilderElement,
  Math as WordMath,
  MathFunction,
  MathAngledBrackets,
  MathCurlyBrackets,
  MathFraction,
  MathIntegral,
  MathLimitLower,
  MathRadical,
  MathRoundBrackets,
  MathRun,
  MathSquareBrackets,
  MathSubScript,
  MathSubSuperScript,
  MathSum,
  MathSuperScript,
  type MathComponent,
} from 'docx';
import { isMathFunctionName, latexToUnicode, parseLatex, type MathNode } from '@notes-jpg/shared';

/**
 * LaTeX → native Word equations (OMML) through the `docx` math components (D94): fractions,
 * radicals, scripts, ∑ and ∫ with limits, lim, functions (sin x), brackets; upright runs for
 * units and \text. Accents (\vec, \hat) and matrices have no `docx` component, so they are built
 * as raw OMML elements (`m:acc`, `m:m`) with `BuilderElement`. Each line of a multi-line
 * environment (aligned, cases) is its own equation. Never throws: on any problem the caller gets
 * a single Unicode run.
 */

/** Raw OMML element (`m:acc`, `m:m` …) — accepted wherever a math component is. */
function el(name: string, children: unknown[] = [], val?: string): MathComponent {
  return new BuilderElement({
    name,
    ...(val !== undefined ? { attributes: { val: { key: 'm:val', value: val } } } : {}),
    children: children as never,
  }) as unknown as MathComponent;
}

function accent(mark: string, children: MathComponent[]): MathComponent {
  return el('m:acc', [el('m:accPr', [el('m:chr', [], mark)]), el('m:e', children)]);
}

function matrix(rows: MathComponent[][][]): MathComponent {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  return el('m:m', [
    el('m:mPr', [el('m:mcs', [el('m:mc', [el('m:mcPr', [el('m:count', [], String(cols)), el('m:mcJc', [], 'center')])])])]),
    ...rows.map((r) =>
      el('m:mr', Array.from({ length: cols }, (_, i) => el('m:e', r[i]?.length ? r[i]! : [run('')]))),
    ),
  ]);
}

const MATRIX_BRACKETS: Record<string, string> = {
  pmatrix: '()', bmatrix: '[]', Bmatrix: '{}', vmatrix: '||', Vmatrix: '‖‖',
};

/** Characters that end the operand of ∑ / ∫ ("∑ k = …": the operand is "k"). */
const RELATION = /^[=<>≤≥≈≠≡→⇒⇔⇌←↔∼≅∝]/;

function upright(text: string): MathRun {
  return new MathRun({ text, style: 'plain' });
}

function run(text: string): MathRun {
  return new MathRun(text);
}

function unicodeOf(nodes: MathNode[]): string {
  return nodes.map(nodeText).join('');
}

function nodeText(node: MathNode): string {
  switch (node.t) {
    case 'text':
    case 'name':
      return node.v;
    case 'group':
      return unicodeOf(node.c);
    default:
      return '';
  }
}

function convert(nodes: MathNode[], depth = 0): MathComponent[] {
  const out: MathComponent[] = [];
  let buffer = '';
  const flush = () => {
    if (buffer) out.push(run(buffer));
    buffer = '';
  };
  if (depth > 30) return [run(nodes.map(nodeText).join(''))];

  for (let k = 0; k < nodes.length; k++) {
    const node = nodes[k]!;
    switch (node.t) {
      case 'text':
        if (node.v === '\n') break;
        buffer += node.v;
        break;
      case 'name': {
        flush();
        const next = nodes[k + 1];
        // sin θ, log x: a Word function (upright name, proper spacing) applied to the next atom.
        if (isMathFunctionName(node.v) && next && next.t !== 'scripts' && !(next.t === 'text' && /^\s*$/.test(next.v))) {
          k++;
          out.push(new MathFunction({ name: [upright(node.v)], children: convert([next], depth + 1) }));
        } else out.push(upright(node.v));
        break;
      }
      case 'group':
        flush();
        out.push(...convert(node.c, depth + 1));
        break;
      case 'frac':
        flush();
        out.push(
          new MathFraction({
            numerator: convert(node.n, depth + 1),
            denominator: convert(node.d, depth + 1),
          }),
        );
        break;
      case 'sqrt':
        flush();
        out.push(
          new MathRadical({
            children: convert(node.c, depth + 1),
            ...(node.deg ? { degree: convert(node.deg, depth + 1) } : {}),
          }),
        );
        break;
      case 'scripts': {
        flush();
        const baseText = node.base.length === 1 ? nodeText(node.base[0]!) : '';
        const sub = node.sub ? convert(node.sub, depth + 1) : undefined;
        const sup = node.sup ? convert(node.sup, depth + 1) : undefined;
        if (baseText === '∑' || baseText === '∫') {
          // The operand runs until a relation sign or the end.
          const operand: MathNode[] = [];
          while (k + 1 < nodes.length) {
            const next = nodes[k + 1]!;
            if (next.t === 'text' && RELATION.test(next.v.trim())) break;
            operand.push(next);
            k++;
          }
          const children = convert(operand, depth + 1);
          const opts = {
            children: children.length ? children : [run('')],
            ...(sub ? { subScript: sub } : {}),
            ...(sup ? { superScript: sup } : {}),
          };
          out.push(baseText === '∑' ? new MathSum(opts) : new MathIntegral(opts));
          break;
        }
        if (node.base.length === 1 && node.base[0]!.t === 'name' && /^(lim|max|min|sup|inf)/.test(node.base[0]!.v) && sub && !sup) {
          out.push(new MathLimitLower({ children: [upright(node.base[0]!.v)], limit: sub }));
          break;
        }
        const base = node.base.length ? convert(node.base, depth + 1) : [run('')];
        if (sub && sup) out.push(new MathSubSuperScript({ children: base, subScript: sub, superScript: sup }));
        else if (sup) out.push(new MathSuperScript({ children: base, superScript: sup }));
        else if (sub) out.push(new MathSubScript({ children: base, subScript: sub }));
        else out.push(...base);
        break;
      }
      case 'delim': {
        flush();
        const children = convert(node.c, depth + 1);
        const pair = node.open + node.close;
        if (pair === '()') out.push(new MathRoundBrackets({ children }));
        else if (pair === '[]') out.push(new MathSquareBrackets({ children }));
        else if (pair === '{}') out.push(new MathCurlyBrackets({ children }));
        else if (pair === '⟨⟩') out.push(new MathAngledBrackets({ children }));
        else out.push(run(node.open), ...children, run(node.close));
        break;
      }
      case 'accent':
        flush();
        if (node.mark === '\u0332' || node.mark === '\u0305' || node.mark === '\u0304')
          out.push(el('m:bar', [el('m:barPr', [el('m:pos', [], node.mark === '\u0332' ? 'bot' : 'top')]), el('m:e', convert(node.c, depth + 1))]));
        else out.push(accent(node.mark, convert(node.c, depth + 1)));
        break;
      case 'table': {
        flush();
        if (/matrix$/.test(node.env)) {
          const m = matrix(node.rows.map((r) => r.map((c) => convert(c, depth + 1))));
          const pair = MATRIX_BRACKETS[node.env];
          if (pair === '()') out.push(new MathRoundBrackets({ children: [m] }));
          else if (pair === '[]') out.push(new MathSquareBrackets({ children: [m] }));
          else if (pair === '{}') out.push(new MathCurlyBrackets({ children: [m] }));
          else if (pair) out.push(run(pair[0]!), m, run(pair[1]!));
          else out.push(m);
        } else buffer += renderNodeUnicode(node);
        break;
      }
    }
  }
  flush();
  return out;
}

/** Minimal Unicode for accents and tables (rows joined with "; "). */
function renderNodeUnicode(node: MathNode): string {
  if (node.t === 'accent') return unicodeOf(node.c) + node.mark;
  if (node.t === 'table') {
    const rows = node.rows.map((r) => r.map((c) => flatText(c)).join(' '));
    const brackets: Record<string, [string, string]> = {
      pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'],
    };
    const [o, c] = brackets[node.env] ?? ['', ''];
    return `${o}${rows.join('; ')}${c}`;
  }
  return flatText([node]);
}

function flatText(nodes: MathNode[]): string {
  let s = '';
  for (const n of nodes) {
    if (n.t === 'text' || n.t === 'name') s += n.v;
    else if (n.t === 'group') s += flatText(n.c);
    else if (n.t === 'frac') s += `${flatText(n.n)}/${flatText(n.d)}`;
    else if (n.t === 'sqrt') s += `√(${flatText(n.c)})`;
    else if (n.t === 'scripts') s += flatText(n.base) + (n.sub ? `_${flatText(n.sub)}` : '') + (n.sup ? `^${flatText(n.sup)}` : '');
    else s += renderNodeUnicode(n);
  }
  return s;
}

/** Splits a top-level aligned/gathered/cases environment into its rows (one equation each). */
function lines(nodes: MathNode[]): MathNode[][] {
  const meaningful = nodes.filter((n) => !(n.t === 'text' && n.v.trim() === ''));
  const table = meaningful.length === 1 ? meaningful[0]! : undefined;
  if (table && table.t === 'table') {
    if (!/matrix$/.test(table.env) && table.env !== 'binom') {
      return table.rows.map((row) => row.flatMap((cell, i) => (i > 0 ? [{ t: 'text', v: ' ' } as MathNode, ...cell] : cell)));
    }
  }
  return [nodes];
}

/**
 * Word equations for one LaTeX span: one `Math` per line (a display `aligned` gives several,
 * everything else one). Falls back to a Unicode run if conversion fails.
 */
export function latexToWordMath(tex: string, display: boolean): WordMath[] {
  try {
    const nodes = parseLatex(tex);
    const rows = display ? lines(nodes) : [nodes];
    return rows.map((row) => new WordMath({ children: convert(row) }));
  } catch {
    return [new WordMath({ children: [run(latexToUnicode(tex, { display }))] })];
  }
}
