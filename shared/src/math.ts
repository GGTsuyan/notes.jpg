/**
 * Math in study text (D94).
 *
 * The reader writes equations as LaTeX between `$…$` (inline) and `$$…$$` (display); `\(…\)`
 * and `\[…\]` are accepted too. Everything here is pure, never throws and never recurses without
 * a depth limit, so hostile or malformed input only ever degrades to plain text.
 *
 * - {@link splitMath}: text → text / math segments (money such as "$5 and $10" stays text).
 * - {@link repairLatexEscapes}: undoes JSON escapes that ate a backslash (`\frac` → form feed + "rac").
 * - {@link parseLatex}: a small, forgiving LaTeX subset → {@link MathNode} tree (Word equations).
 * - {@link latexToUnicode} / {@link mathToPlainText}: readable Unicode (½, x², √, ∫, H₂SO₄) for
 *   the PDF reviewer, CSV and anywhere MathML can't be shown.
 */

export type MathSegment =
  { kind: 'text'; text: string } | { kind: 'math'; tex: string; display: boolean; raw: string };

/** Longest math span that is treated as math (longer spans stay text). */
const MAX_MATH_LENGTH = 4_000;

/** Cheap check: could this string contain math at all? */
export function mayContainMath(text: string): boolean {
  return text.includes('$') || text.includes('\\(') || text.includes('\\[');
}

/** True when {@link splitMath} finds at least one math segment. */
export function hasMath(text: string): boolean {
  return mayContainMath(text) && splitMath(text).some((s) => s.kind === 'math');
}

function isSpace(ch: string | undefined): boolean {
  return ch === undefined || /\s/.test(ch);
}

/**
 * Index of the next unescaped `close` at or after `from`, or -1. Inline math stays on one line;
 * display math may span lines but never a blank line (TeX forbids it, and it stops one broken
 * delimiter from pairing with the next equation's opening).
 */
function findClose(text: string, close: string, from: number, allowNewline: boolean): number {
  for (let i = from; i < text.length; i++) {
    const ch = text[i]!;
    if (text.startsWith(close, i)) return i;
    if (ch === '\\') {
      i++; // skip the escaped character (\$ inside math is a literal dollar)
      continue;
    }
    if (ch === '\n' && (!allowNewline || /^\n[ \t]*\n/.test(text.slice(i, i + 40)))) return -1;
    if (i - from > MAX_MATH_LENGTH) return -1;
  }
  return -1;
}

/**
 * Splits text into plain and math segments.
 *
 * Rules (Pandoc-style, so money is safe):
 * - `$$…$$` and `\[…\]` are display math and may span lines;
 * - `$…$` is inline math only when the opening `$` is followed by a non-space, the closing `$`
 *   is preceded by a non-space and NOT followed by a digit, and both are on the same line
 *   ("$5 and $10", "$5-$10", "costs $5." stay text);
 * - `\(…\)` is inline math;
 * - `\$` is a literal dollar sign (the backslash is removed in text);
 * - empty math (`$$ $$`) and anything unclosed stay text.
 */
export function splitMath(text: string): MathSegment[] {
  if (!mayContainMath(text)) return text ? [{ kind: 'text', text }] : [];
  const out: MathSegment[] = [];
  let buf = '';
  const pushText = (s: string) => {
    buf += s;
  };
  const flush = () => {
    if (buf) out.push({ kind: 'text', text: buf });
    buf = '';
  };
  const pushMath = (tex: string, display: boolean, raw: string) => {
    flush();
    out.push({ kind: 'math', tex, display, raw });
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '\\') {
      const next = text[i + 1];
      if (next === '$') {
        pushText('$');
        i += 2;
        continue;
      }
      if (next === '(' || next === '[') {
        const close = next === '(' ? '\\)' : '\\]';
        const end = findClose(text, close, i + 2, next === '[');
        const tex = end >= 0 ? text.slice(i + 2, end) : '';
        if (end >= 0 && tex.trim()) {
          pushMath(tex.trim(), next === '[', text.slice(i, end + 2));
          i = end + 2;
          continue;
        }
      }
      pushText(ch);
      i += 1;
      continue;
    }
    if (ch === '$') {
      if (text[i + 1] === '$') {
        const end = findClose(text, '$$', i + 2, true);
        const tex = end >= 0 ? text.slice(i + 2, end) : '';
        if (end >= 0 && tex.trim()) {
          pushMath(tex.trim(), true, text.slice(i, end + 2));
          i = end + 2;
          continue;
        }
        pushText('$$');
        i += 2;
        continue;
      }
      if (!isSpace(text[i + 1])) {
        // The next unescaped $ must be a valid close: after a non-space and not before a digit.
        // Otherwise this $ is money ("$5-$10", "$10; … $x$") and stays text.
        const end = findClose(text, '$', i + 1, false);
        if (end > i + 1 && !isSpace(text[end - 1]) && !/[0-9]/.test(text[end + 1] ?? '')) {
          pushMath(text.slice(i + 1, end), false, text.slice(i, end + 1));
          i = end + 1;
          continue;
        }
      }
      pushText('$');
      i += 1;
      continue;
    }
    pushText(ch);
    i += 1;
  }
  flush();
  return out;
}

/**
 * Repairs a display equation whose closing `$$` came out broken: a line that starts with `$$`,
 * has no other `$$` and ends in `$` or `$|` gets `$$` at the end. Other text is unchanged.
 */
export function repairMathDelimiters(text: string): string {
  if (!text.includes('$$')) return text;
  return text.replace(/^([ \t]*\$\$(?:(?!\$\$)[^\n])*?[^\s$\\])\$\|?[ \t]*$/gm, '$1$$$$');
}

/**
 * A short one-line field that is LaTeX without delimiters ("\lambda = \frac{v}{f}") gets `$…$`
 * around it. Only when it holds a LaTeX command and at most one ordinary word, so prose that
 * mentions a backslash is left alone.
 */
export function wrapBareLatex(text: string): string {
  if (text.includes('$') || text.includes('\n') || text.length > 300) return text;
  if (!/\\(?:[A-Za-z]{2,}|[,;!])/.test(text)) return text;
  if (/\\[[(]/.test(text)) return text; // \( … \) / \[ … \] are already delimiters
  const prose = text.replace(/\\[A-Za-z]+\*?(\{[^{}]*\})*/g, ' ').match(/\p{L}{3,}/gu);
  return (prose?.length ?? 0) <= 1 ? `$${text.trim()}$` : text;
}

// ---------------------------------------------------------------------------------------------
// JSON escape repair

/**
 * LaTeX commands whose backslash a JSON writer can mistake for an escape: `\b`, `\f`, `\n`, `\r`,
 * `\t` + the rest of the name. Only names in this list are repaired.
 */
const ESCAPE_VICTIMS: Record<string, readonly string[]> = {
  '\b': [
    'eta',
    'egin',
    'ar',
    'f',
    'oldsymbol',
    'inom',
    'ig',
    'Big',
    'ot',
    'ullet',
    'mod',
    'ackslash',
    'ecause',
    'igcup',
    'igcap',
    'm',
    'oxed',
    'rack',
  ],
  '\f': ['rac', 'orall', 'lat', 'box', 'box'],
  '\t': [
    'heta',
    'au',
    'imes',
    'ext',
    'extbf',
    'extit',
    'extrm',
    'o',
    'an',
    'anh',
    'riangle',
    'ilde',
    'frac',
    'herefore',
    'op',
    'hinspace',
    'extstyle',
    'ag',
  ],
  '\r': [
    'ho',
    'ight',
    'ightarrow',
    'ightleftharpoons',
    'angle',
    'm',
    'ceil',
    'floor',
    'Rightarrow',
    'oot',
  ],
  '\n': [
    'u',
    'abla',
    'eq',
    'eg',
    'ot',
    'otin',
    'e',
    'i',
    'ewline',
    'ormalsize',
    'mid',
    'leq',
    'geq',
    'ewcommand',
  ],
};
const LETTER = /[A-Za-z]/;

function repairRun(s: string, chars: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    const names = chars.includes(ch) ? ESCAPE_VICTIMS[ch] : undefined;
    if (names) {
      let j = i + 1;
      while (j < s.length && LETTER.test(s[j]!)) j++;
      const word = s.slice(i + 1, j);
      if (word && names.includes(word)) {
        const letter = { '\b': 'b', '\f': 'f', '\t': 't', '\r': 'r', '\n': 'n' }[ch]!;
        out += `\\${letter}${word}`;
        i = j - 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/**
 * Reverses JSON escapes that swallowed a LaTeX backslash. Backspace, form feed and tab never
 * belong in notes, so `\b`/`\f`/`\t` + a known command name is repaired anywhere; carriage return
 * and newline are repaired only inside `$…$`/`$$…$$` (a real line break may start with "u…").
 * Text without these control characters is returned unchanged.
 */
export function repairLatexEscapes(text: string): string {
  const hasTabLike = /[\b\f\t]/.test(text);
  if (!hasTabLike && !(text.includes('$') && /[\r\n]/.test(text))) return text;
  let s = hasTabLike ? repairRun(text, '\b\f\t') : text;
  if (s.includes('$') && /[\r\n]/.test(s)) {
    s = s.replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g, (m) => repairRun(m, '\r\n'));
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// LaTeX subset parser

export type MathNode =
  /** Characters shown as they are (letters, digits, operators, mapped symbols). */
  | { t: 'text'; v: string }
  /** Upright words: function names (sin, lim) and \text{…} content. */
  | { t: 'name'; v: string }
  | { t: 'group'; c: MathNode[] }
  | { t: 'frac'; n: MathNode[]; d: MathNode[] }
  | { t: 'sqrt'; c: MathNode[]; deg?: MathNode[] }
  | { t: 'scripts'; base: MathNode[]; sup?: MathNode[]; sub?: MathNode[] }
  /** \vec, \hat, \bar …: `mark` is a combining character. */
  | { t: 'accent'; c: MathNode[]; mark: string }
  | { t: 'delim'; open: string; close: string; c: MathNode[] }
  /** Environments with rows (matrix, aligned, cases …): rows → cells → nodes. */
  | { t: 'table'; env: string; rows: MathNode[][][] };

const GREEK: Record<string, string> = {
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ϵ',
  varepsilon: 'ε',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  vartheta: 'ϑ',
  iota: 'ι',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  omicron: 'ο',
  pi: 'π',
  varpi: 'ϖ',
  rho: 'ρ',
  varrho: 'ϱ',
  sigma: 'σ',
  varsigma: 'ς',
  tau: 'τ',
  upsilon: 'υ',
  phi: 'ϕ',
  varphi: 'φ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Xi: 'Ξ',
  Pi: 'Π',
  Sigma: 'Σ',
  Upsilon: 'Υ',
  Phi: 'Φ',
  Psi: 'Ψ',
  Omega: 'Ω',
};

const SYMBOLS: Record<string, string> = {
  times: '×',
  cdot: '·',
  pm: '±',
  mp: '∓',
  div: '÷',
  ast: '∗',
  star: '⋆',
  circ: '∘',
  bullet: '•',
  leq: '≤',
  le: '≤',
  geq: '≥',
  ge: '≥',
  neq: '≠',
  ne: '≠',
  approx: '≈',
  equiv: '≡',
  propto: '∝',
  sim: '∼',
  simeq: '≃',
  cong: '≅',
  ll: '≪',
  gg: '≫',
  infty: '∞',
  partial: '∂',
  nabla: '∇',
  int: '∫',
  iint: '∬',
  iiint: '∭',
  oint: '∮',
  sum: '∑',
  prod: '∏',
  coprod: '∐',
  bigcup: '⋃',
  bigcap: '⋂',
  to: '→',
  rightarrow: '→',
  longrightarrow: '⟶',
  leftarrow: '←',
  gets: '←',
  longleftarrow: '⟵',
  leftrightarrow: '↔',
  Rightarrow: '⇒',
  implies: '⇒',
  Leftarrow: '⇐',
  Leftrightarrow: '⇔',
  iff: '⇔',
  rightleftharpoons: '⇌',
  leftrightharpoons: '⇋',
  uparrow: '↑',
  downarrow: '↓',
  mapsto: '↦',
  longmapsto: '⟼',
  degree: '°',
  angle: '∠',
  measuredangle: '∡',
  perp: '⊥',
  parallel: '∥',
  triangle: '△',
  in: '∈',
  notin: '∉',
  ni: '∋',
  subset: '⊂',
  subseteq: '⊆',
  supset: '⊃',
  supseteq: '⊇',
  cup: '∪',
  cap: '∩',
  emptyset: '∅',
  varnothing: '∅',
  forall: '∀',
  exists: '∃',
  nexists: '∄',
  neg: '¬',
  lnot: '¬',
  land: '∧',
  wedge: '∧',
  lor: '∨',
  vee: '∨',
  oplus: '⊕',
  otimes: '⊗',
  therefore: '∴',
  because: '∵',
  ldots: '…',
  dots: '…',
  cdots: '⋯',
  vdots: '⋮',
  ddots: '⋱',
  prime: '′',
  hbar: 'ℏ',
  ell: 'ℓ',
  Re: 'ℜ',
  Im: 'ℑ',
  aleph: 'ℵ',
  mid: '|',
  vert: '|',
  Vert: '‖',
  '|': '‖',
  langle: '⟨',
  rangle: '⟩',
  lfloor: '⌊',
  rfloor: '⌋',
  lceil: '⌈',
  rceil: '⌉',
  lbrace: '{',
  rbrace: '}',
  lbrack: '[',
  rbrack: ']',
  backslash: '\\',
  '%': '%',
  $: '$',
  '&': '&',
  '#': '#',
  _: '_',
  '{': '{',
  '}': '}',
  ',': ' ',
  ';': ' ',
  ':': ' ',
  '>': ' ',
  '!': '',
  ' ': ' ',
  quad: '  ',
  qquad: '    ',
  thinspace: ' ',
  enspace: ' ',
  colon: ':',
  lt: '<',
  gt: '>',
  cdotp: '·',
  checkmark: '✓',
  square: '□',
  Box: '□',
  blacksquare: '■',
  diamond: '⋄',
  dagger: '†',
  S: '§',
  P: '¶',
  copyright: '©',
  surd: '√',
  top: '⊤',
  bot: '⊥',
  vdash: '⊢',
  models: '⊨',
  setminus: '∖',
  smallsetminus: '∖',
  complement: '∁',
  Diamond: '◇',
  varpropto: '∝',
  doteq: '≐',
  prec: '≺',
  succ: '≻',
  leqslant: '⩽',
  geqslant: '⩾',
  nless: '≮',
  ngtr: '≯',
  lesssim: '≲',
  gtrsim: '≳',
  rightharpoonup: '⇀',
  leftharpoondown: '↽',
  nearrow: '↗',
  searrow: '↘',
  longleftrightarrow: '⟷',
  Longrightarrow: '⟹',
  Longleftrightarrow: '⟺',
  xrightarrow: '→',
};

const FUNCTIONS = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'coth',
  'log',
  'ln',
  'lg',
  'exp',
  'lim',
  'liminf',
  'limsup',
  'max',
  'min',
  'sup',
  'inf',
  'det',
  'dim',
  'ker',
  'deg',
  'gcd',
  'lcm',
  'arg',
  'Pr',
  'mod',
  'bmod',
  'hom',
  'sgn',
  'Var',
  'Cov',
]);

const ACCENTS: Record<string, string> = {
  vec: '⃗',
  overrightarrow: '⃗',
  hat: '̂',
  widehat: '̂',
  bar: '̄',
  overline: '̅',
  dot: '̇',
  ddot: '̈',
  tilde: '̃',
  widetilde: '̃',
  underline: '̲',
  acute: '́',
  grave: '̀',
  breve: '̆',
  check: '̌',
};

/** Commands that just wrap their argument (font/style changes). */
const WRAPPERS = new Set([
  'mathbf',
  'mathit',
  'mathsf',
  'mathtt',
  'mathcal',
  'mathbb',
  'mathfrak',
  'mathscr',
  'bm',
  'boldsymbol',
  'displaystyle',
  'textstyle',
  'boxed',
  'cancel',
  'bcancel',
  'xcancel',
  'pmb',
  'emph',
  'mathnormal',
  'underbrace',
  'overbrace',
  'phantom',
  'textbf',
  'textit',
]);
/** Commands whose argument is upright text. */
const TEXTS = new Set([
  'text',
  'textrm',
  'mathrm',
  'operatorname',
  'textnormal',
  'mbox',
  'textsf',
  'texttt',
  'unit',
]);
/** Size/spacing commands that are dropped. */
const IGNORED = new Set([
  'left',
  'right',
  'big',
  'Big',
  'bigg',
  'Bigg',
  'bigl',
  'bigr',
  'Bigl',
  'Bigr',
  'biggl',
  'biggr',
  'middle',
  'limits',
  'nolimits',
  'nonumber',
  'notag',
  'label',
  'scriptstyle',
  'scriptscriptstyle',
  'tiny',
  'small',
  'normalsize',
  'large',
  'Large',
  'huge',
  'color',
  'hline',
  'newline',
  'strut',
]);

const MAX_DEPTH = 40;
const MAX_TEX = 4_000;

class Parser {
  i = 0;
  depth: number;
  readonly s: string;
  constructor(s: string, depth: number) {
    this.s = s;
    this.depth = depth;
  }

  /** Parses until end, `}` (group end), `&`/`\\` (cell/row end in tables) or `\end`/`\right`. */
  list(stopAtCell = false): MathNode[] {
    const out: MathNode[] = [];
    while (this.i < this.s.length) {
      const ch = this.s[this.i]!;
      if (ch === '}') return out;
      if (stopAtCell && (ch === '&' || this.s.startsWith('\\\\', this.i))) return out;
      if (this.depth > 0 && this.atEndOrRight()) return out;
      if (ch === '^' || ch === '_') {
        this.i++;
        const arg = this.argument();
        const prev = out.pop();
        let node: Extract<MathNode, { t: 'scripts' }>;
        if (prev && prev.t === 'scripts' && !(ch === '^' ? prev.sup : prev.sub)) node = prev;
        else node = { t: 'scripts', base: prev ? [prev] : [] };
        if (ch === '^') node.sup = arg;
        else node.sub = arg;
        out.push(node);
        continue;
      }
      if (ch === "'") {
        // f'(x): prime as a superscript-like mark
        this.i++;
        out.push({ t: 'text', v: '′' });
        continue;
      }
      const atom = this.atom(stopAtCell);
      if (atom) out.push(atom);
    }
    return out;
  }

  /** At `\end` or `\right` (not `\rightarrow`, `\endash`). */
  atEndOrRight(): boolean {
    return /^\\(?:end|right)(?![A-Za-z])/.test(this.s.slice(this.i, this.i + 8));
  }

  private enter<T>(fn: () => T, fallback: T): T {
    if (this.depth >= MAX_DEPTH) return fallback;
    this.depth++;
    try {
      return fn();
    } finally {
      this.depth--;
    }
  }

  private skipSpaces(): void {
    while (this.i < this.s.length && /\s/.test(this.s[this.i]!)) this.i++;
  }

  /** `{…}` group or a single token, as a node list. */
  argument(): MathNode[] {
    this.skipSpaces();
    if (this.i >= this.s.length) return [];
    if (this.s[this.i] === '{') return this.braced();
    const atom = this.atom(false);
    return atom ? [atom] : [];
  }

  private braced(): MathNode[] {
    this.i++; // {
    const inner = this.enter(() => this.list(), [] as MathNode[]);
    if (this.s[this.i] === '}') this.i++;
    return inner;
  }

  /** Raw text of a `{…}` argument (for \text, \begin names). */
  private rawArgument(): string {
    this.skipSpaces();
    if (this.s[this.i] !== '{') {
      const ch = this.s[this.i] ?? '';
      this.i++;
      return ch;
    }
    let level = 0;
    const start = this.i + 1;
    for (; this.i < this.s.length; this.i++) {
      const ch = this.s[this.i];
      if (ch === '\\') {
        this.i++;
        continue;
      }
      if (ch === '{') level++;
      else if (ch === '}' && --level === 0) {
        const raw = this.s.slice(start, this.i);
        this.i++;
        return raw;
      }
    }
    return this.s.slice(start);
  }

  private optional(): MathNode[] | undefined {
    this.skipSpaces();
    if (this.s[this.i] !== '[') return undefined;
    const end = this.s.indexOf(']', this.i);
    if (end < 0) return undefined;
    const inner = parseLatex(this.s.slice(this.i + 1, end), this.depth + 1);
    this.i = end + 1;
    return inner;
  }

  private delimiter(): string {
    this.skipSpaces();
    if (this.s[this.i] === '\\') {
      const m = /^\\([A-Za-z]+|.)/.exec(this.s.slice(this.i));
      if (!m) return '';
      this.i += m[0].length;
      const name = m[1]!;
      return SYMBOLS[name] ?? (name === '{' || name === '}' ? name : '');
    }
    const ch = this.s[this.i] ?? '';
    this.i++;
    return ch === '.' ? '' : ch;
  }

  atom(stopAtCell: boolean): MathNode | null {
    const ch = this.s[this.i]!;
    if (ch === '{') return { t: 'group', c: this.braced() };
    if (ch === '\\') return this.command(stopAtCell);
    if (/\s/.test(ch)) {
      this.skipSpaces();
      return { t: 'text', v: ' ' };
    }
    if (ch === '~') {
      this.i++;
      return { t: 'text', v: ' ' };
    }
    if (ch === '&') {
      this.i++;
      return { t: 'text', v: ' ' };
    }
    this.i++;
    if (ch === '-') return { t: 'text', v: '−' };
    if (ch === '*') return { t: 'text', v: '∗' };
    return { t: 'text', v: ch };
  }

  private command(stopAtCell: boolean): MathNode | null {
    const m = /^\\([A-Za-z]+\*?|.)/.exec(this.s.slice(this.i));
    if (!m) {
      this.i++;
      return null;
    }
    this.i += m[0].length;
    const name = m[1]!.replace(/\*$/, '');
    // As in TeX, spaces after a control word only end its name ("\Sigma F" is ΣF).
    if (/^[A-Za-z]/.test(name)) this.skipSpaces();
    if (name === '\\') return stopAtCell ? null : { t: 'text', v: '\n' };
    if (GREEK[name]) return { t: 'text', v: GREEK[name] };
    if (name === 'left') {
      const open = this.delimiter();
      const c = this.enter(() => this.list(), [] as MathNode[]);
      let close = '';
      if (this.atEndOrRight() && this.s.startsWith('\\right', this.i)) {
        this.i += '\\right'.length;
        close = this.delimiter();
      }
      return { t: 'delim', open, close, c };
    }
    if (name === 'right') return null; // unmatched
    if (SYMBOLS[name] !== undefined) {
      if (name === 'xrightarrow') {
        this.optional();
        const over = this.argument();
        return { t: 'scripts', base: [{ t: 'text', v: '→' }], sup: over.length ? over : undefined };
      }
      return { t: 'text', v: SYMBOLS[name] };
    }
    if (FUNCTIONS.has(name)) return { t: 'name', v: name };
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac') {
      const n = this.argument();
      const d = this.argument();
      return { t: 'frac', n, d };
    }
    if (name === 'binom' || name === 'dbinom' || name === 'tbinom') {
      const n = this.argument();
      const k = this.argument();
      return {
        t: 'delim',
        open: '(',
        close: ')',
        c: [{ t: 'table', env: 'binom', rows: [[n], [k]] }],
      };
    }
    if (name === 'sqrt') {
      const deg = this.optional();
      return { t: 'sqrt', c: this.argument(), ...(deg ? { deg } : {}) };
    }
    if (ACCENTS[name]) return { t: 'accent', mark: ACCENTS[name], c: this.argument() };
    if (TEXTS.has(name)) {
      const raw = this.rawArgument();
      // \mathrm{H_2O}: keep scripts working inside upright text.
      if (name !== 'text' && name !== 'mbox' && /[\\^_{]/.test(raw)) {
        return { t: 'group', c: parseLatex(raw, this.depth + 1).map(upright) };
      }
      return { t: 'name', v: raw.replace(/\\([%$&#_{} ])/g, '$1').replace(/~/g, ' ') };
    }
    if (name === 'ce' || name === 'pu')
      return { t: 'group', c: parseLatex(chemToLatex(this.rawArgument()), this.depth + 1) };
    if (name === 'begin') return this.environment(this.rawArgument());
    if (name === 'end') {
      this.rawArgument();
      return null;
    }
    if (name === 'color' || name === 'textcolor') {
      this.rawArgument();
      return name === 'textcolor' ? { t: 'group', c: this.argument() } : null;
    }
    if (name === 'stackrel' || name === 'overset') {
      const over = this.argument();
      const base = this.argument();
      return { t: 'scripts', base, sup: over };
    }
    if (name === 'underset') {
      const under = this.argument();
      const base = this.argument();
      return { t: 'scripts', base, sub: under };
    }
    if (name === 'hspace' || name === 'vspace' || name === 'label' || name === 'tag') {
      this.rawArgument();
      return name === 'hspace' ? { t: 'text', v: ' ' } : null;
    }
    if (name === 'mathring') return { t: 'accent', mark: '̊', c: this.argument() };
    if (WRAPPERS.has(name)) return { t: 'group', c: this.argument() };
    if (IGNORED.has(name)) return null;
    if (name === 'not') {
      const next = this.argument();
      return { t: 'group', c: [...next, { t: 'text', v: '̸' }] };
    }
    // Unknown command: show its name rather than losing it.
    return { t: 'name', v: name };
  }

  private environment(env: string): MathNode {
    const name = env.replace(/\*$/, '');
    if (name === 'array' || name === 'tabular') this.rawArgument(); // column spec
    const rows: MathNode[][][] = [];
    let row: MathNode[][] = [];
    this.enter(() => {
      while (this.i < this.s.length) {
        const cell = this.list(true);
        row.push(cell);
        if (this.s[this.i] === '&') {
          this.i++;
          continue;
        }
        if (this.s.startsWith('\\\\', this.i)) {
          this.i += 2;
          this.optional(); // \\[2pt]
          rows.push(row);
          row = [];
          continue;
        }
        if (this.atEndOrRight() && this.s.startsWith('\\end', this.i)) {
          this.i += 4;
          this.rawArgument();
          break;
        }
        if (this.s[this.i] === '}') {
          this.i++; // stray brace inside an environment
          continue;
        }
        if (this.atEndOrRight()) break;
        if (this.i >= this.s.length) break;
      }
      return null;
    }, null);
    if (row.length && !(row.length === 1 && row[0]!.length === 0)) rows.push(row);
    return { t: 'table', env: name, rows };
  }
}

/** Letters inside \mathrm{…} stay upright, also inside scripts and groups (H₂SO₄, m/s²). */
function upright(node: MathNode): MathNode {
  switch (node.t) {
    case 'text':
      return /^[A-Za-z]+$/.test(node.v) ? { t: 'name', v: node.v } : node;
    case 'group':
      return { t: 'group', c: node.c.map(upright) };
    case 'scripts':
      return {
        t: 'scripts',
        base: node.base.map(upright),
        ...(node.sup ? { sup: node.sup.map(upright) } : {}),
        ...(node.sub ? { sub: node.sub.map(upright) } : {}),
      };
    case 'frac':
      return { t: 'frac', n: node.n.map(upright), d: node.d.map(upright) };
    default:
      return node;
  }
}

/** True for operator names such as sin, cos, log, lim (drawn upright, with a space). */
export function isMathFunctionName(name: string): boolean {
  return FUNCTIONS.has(name);
}

/** Parses a LaTeX math string into a node list. Never throws. */
export function parseLatex(tex: string, depth = 0): MathNode[] {
  if (depth > MAX_DEPTH) return [{ t: 'text', v: tex }];
  const p = new Parser(tex.slice(0, MAX_TEX), depth);
  const out: MathNode[] = [];
  // An unbalanced "}" stops a list; keep going after it.
  let guard = 0;
  while (guard++ < 1000) {
    out.push(...p.list());
    if (p.i >= p.s.length) break;
    p.i++;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Chemistry (\ce{…}) → LaTeX

const CHEM_ARROWS: Record<string, string> = {
  '->': '\\rightarrow',
  '<-': '\\leftarrow',
  '<->': '\\leftrightarrow',
  '<=>': '\\rightleftharpoons',
  '<=>>': '\\rightleftharpoons',
  '<<=>': '\\rightleftharpoons',
  '=': '=',
  '+': '+',
};

/** A small mhchem subset: formulas, charges, states, coefficients and reaction arrows. */
export function chemToLatex(src: string): string {
  return src
    .trim()
    .split(/\s+/)
    .map((term) => {
      if (CHEM_ARROWS[term]) return CHEM_ARROWS[term];
      if (term === '^') return '\\uparrow';
      if (term === 'v') return '\\downarrow';
      const m = /^(\d+(?:\/\d+)?|\d*\.\d+)?(.*)$/.exec(term)!;
      const coef = m[1] ?? '';
      let body = m[2] ?? '';
      let charge = '';
      const explicit = /\^\{?([0-9]*[+-]|[+-][0-9]*)\}?$/.exec(body);
      if (explicit) {
        charge = explicit[1]!;
        body = body.slice(0, explicit.index);
      } else {
        const implicit = /([A-Za-z)\]])([0-9]?[+-])$/.exec(body);
        if (implicit && /[A-Z]/.test(body)) {
          charge = implicit[2]!;
          body = body.slice(0, implicit.index + 1);
        }
      }
      const formula = body
        .replace(/(\((?:s|l|g|aq)\))/g, '\\text{$1}')
        .replace(/([A-Za-z)\]])(\d+)/g, '$1_{$2}');
      const out = `${coef}${formula ? `\\mathrm{${formula}}` : ''}${charge ? `^{${charge}}` : ''}`;
      return out;
    })
    .join(' ');
}

// ---------------------------------------------------------------------------------------------
// Unicode rendering

const SUP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '−': '⁻',
  '=': '⁼',
  '(': '⁽',
  ')': '⁾',
  n: 'ⁿ',
  i: 'ⁱ',
  a: 'ᵃ',
  b: 'ᵇ',
  c: 'ᶜ',
  d: 'ᵈ',
  e: 'ᵉ',
  f: 'ᶠ',
  g: 'ᵍ',
  h: 'ʰ',
  j: 'ʲ',
  k: 'ᵏ',
  l: 'ˡ',
  m: 'ᵐ',
  o: 'ᵒ',
  p: 'ᵖ',
  r: 'ʳ',
  s: 'ˢ',
  t: 'ᵗ',
  u: 'ᵘ',
  v: 'ᵛ',
  w: 'ʷ',
  x: 'ˣ',
  y: 'ʸ',
  z: 'ᶻ',
  T: 'ᵀ',
  '′': '′',
  '°': '°',
  '∘': '°',
  ' ': '',
};
const SUB: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '−': '₋',
  '=': '₌',
  '(': '₍',
  ')': '₎',
  a: 'ₐ',
  e: 'ₑ',
  h: 'ₕ',
  i: 'ᵢ',
  j: 'ⱼ',
  k: 'ₖ',
  l: 'ₗ',
  m: 'ₘ',
  n: 'ₙ',
  o: 'ₒ',
  p: 'ₚ',
  r: 'ᵣ',
  s: 'ₛ',
  t: 'ₜ',
  u: 'ᵤ',
  v: 'ᵥ',
  x: 'ₓ',
  ' ': '',
};
const VULGAR: Record<string, string> = {
  '1/2': '½',
  '1/3': '⅓',
  '2/3': '⅔',
  '1/4': '¼',
  '3/4': '¾',
  '1/5': '⅕',
  '2/5': '⅖',
  '3/5': '⅗',
  '4/5': '⅘',
  '1/6': '⅙',
  '5/6': '⅚',
  '1/8': '⅛',
  '3/8': '⅜',
  '5/8': '⅝',
  '7/8': '⅞',
  '1/7': '⅐',
  '1/9': '⅑',
  '1/10': '⅒',
};
const BIG_OPS = new Set(['∑', '∏', '∫', '∬', '∭', '∮', '⋃', '⋂', '∐']);

function mapAll(s: string, table: Record<string, string>): string | null {
  let out = '';
  for (const ch of s) {
    const m = table[ch];
    if (m === undefined) return null;
    out += m;
  }
  return out;
}

/** Wraps in parentheses when the text is more than one "word" (a+b, 2x y). */
function wrap(s: string): string {
  const t = s.trim();
  if (t.length <= 1) return t;
  if (/^[0-9.,]+$/.test(t) || /^\p{L}+$/u.test(t)) return t;
  if (/^[([{|⟨].*[)\]}|⟩]$/.test(t) && balanced(t)) return t;
  if (/^[\p{L}\p{N}.′_^]+$/u.test(t)) return t;
  return `(${t})`;
}

function balanced(t: string): boolean {
  let level = 0;
  for (let i = 0; i < t.length; i++) {
    if ('([{'.includes(t[i]!)) level++;
    else if (')]}'.includes(t[i]!)) level--;
    if (level === 0 && i < t.length - 1) return false;
  }
  return level === 0;
}

interface UnicodeOptions {
  /** Display math: tables (aligned, matrices) become one line per row. */
  display?: boolean;
}

function scriptText(nodes: MathNode[], table: Record<string, string>, mark: '^' | '_'): string {
  const s = render(nodes, {}).trim();
  const mapped = mapAll(s, table);
  if (mapped !== null && mapped !== '') return mapped;
  if (s === '∘' || s === '\\circ') return '°';
  return `${mark}${wrap(s)}`;
}

function renderTable(node: Extract<MathNode, { t: 'table' }>, opts: UnicodeOptions): string {
  const cells = node.rows.map((row) => row.map((cell) => render(cell, {}).trim()));
  const env = node.env;
  const brackets: Record<string, [string, string]> = {
    pmatrix: ['(', ')'],
    bmatrix: ['[', ']'],
    Bmatrix: ['{', '}'],
    vmatrix: ['|', '|'],
    Vmatrix: ['‖', '‖'],
    matrix: ['', ''],
    smallmatrix: ['', ''],
    array: ['', ''],
  };
  if (env === 'binom') return cells.map((r) => r.join(' ')).join(' over ');
  if (env in brackets) {
    const [open, close] = brackets[env]!;
    if (opts.display) return cells.map((r) => `${open}${r.join(' ')}${close}`).join('\n');
    return `${open || '['}${cells.map((r) => r.join(' ')).join('; ')}${close || ']'}`;
  }
  if (env === 'cases' || env === 'dcases') {
    const lines = cells.map((r) => r.filter(Boolean).join(', '));
    return opts.display ? lines.map((l) => `{ ${l}`).join('\n') : `{ ${lines.join('; ')}`;
  }
  // aligned, align, gathered, split, eqnarray, multline …: one equation per row.
  const lines = cells.map((r) => r.join(' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  return lines.join(opts.display ? '\n' : '; ');
}

function render(nodes: MathNode[], opts: UnicodeOptions): string {
  let out = '';
  for (let k = 0; k < nodes.length; k++) {
    const node = nodes[k]!;
    switch (node.t) {
      case 'text':
        out += node.v;
        break;
      case 'name': {
        const next = nodes[k + 1];
        // "mg\sin\theta" → "mg sin θ": a function name is a word of its own.
        if (FUNCTIONS.has(node.v) && /[\p{L}\p{N}\p{No}′)]$/u.test(out)) out += ' ';
        out += node.v;
        if (
          FUNCTIONS.has(node.v) &&
          next &&
          !(next.t === 'text' && /^[\s(]/.test(next.v)) &&
          next.t !== 'delim' &&
          next.t !== 'scripts'
        )
          out += ' ';
        break;
      }
      case 'group':
        out += render(node.c, opts);
        break;
      case 'frac': {
        const n = render(node.n, {}).trim();
        const d = render(node.d, {}).trim();
        const vulgar = VULGAR[`${n}/${d}`];
        if (vulgar) out += vulgar;
        else if (n === 'd' || n === '∂' || (/^(d|∂)[A-Za-z]?$/.test(n) && /^(d|∂)/.test(d)))
          out += `${n}/${d}`;
        else out += `${wrap(n)}/${wrap(d)}`;
        break;
      }
      case 'sqrt': {
        const inner = wrap(render(node.c, {}));
        const deg = node.deg ? render(node.deg, {}).trim() : '';
        const root =
          deg === '3' ? '∛' : deg === '4' ? '∜' : deg ? `${mapAll(deg, SUP) ?? `(${deg})`}√` : '√';
        out += root + inner;
        break;
      }
      case 'scripts': {
        const base = render(node.base, opts);
        const isLim =
          node.base.length === 1 &&
          node.base[0]!.t === 'name' &&
          /^(lim|max|min|sup|inf)/.test((node.base[0] as { v: string }).v);
        if (isLim && node.sub && !node.sup) {
          out += `${base}(${render(node.sub, {}).trim()}) `;
          break;
        }
        const isBig = BIG_OPS.has(base.trim());
        out += base;
        if (node.sub) out += scriptText(node.sub, SUB, '_');
        if (node.sup) {
          const sup = render(node.sup, {}).trim();
          out += sup === '∘' || sup === '\\circ' ? '°' : scriptText(node.sup, SUP, '^');
        }
        if (isBig) out += ' ';
        break;
      }
      case 'accent': {
        const inner = render(node.c, {});
        const chars = [...inner];
        if (node.mark === '̅' || node.mark === '̲') out += chars.map((c) => c + node.mark).join('');
        else if (chars.length === 1) out += inner + node.mark;
        else out += inner + node.mark;
        break;
      }
      case 'delim':
        out += node.open + render(node.c, opts) + node.close;
        break;
      case 'table':
        out += renderTable(node, opts);
        break;
    }
  }
  return out;
}

/** Tidies spacing: no double spaces, nice spacing around = and arrows, no space before , ; ) */
function tidy(s: string): string {
  return s
    .split('\n')
    .map((line) =>
      line
        .replace(/[ \t]+/g, ' ')
        .replace(/ ?([=≈≠≤≥→⇌⇒⇔←↔]) ?/g, ' $1 ')
        .replace(/([^\s([{=±∓]) ?([±∓×÷]) ?/g, '$1 $2 ')
        // a binary + or − with a space on one side gets one on both ("θ− μ" → "θ − μ")
        .replace(/([^\s([{=<>≤≥≈≠→⇌±∓×÷,]) ?([+−]) (?=\S)/g, '$1 $2 ')
        .replace(/([^\s([{=<>≤≥≈≠→⇌±∓×÷,]) ([+−])(?=[^\s,;)])/g, '$1 $2 ')
        .replace(/ ·|· /g, ' · ')
        .replace(/ {2,}/g, ' ')
        .replace(/ ([,;)\]])/g, '$1')
        .replace(/([([]) /g, '$1')
        .trim(),
    )
    .join('\n');
}

/** LaTeX → readable Unicode ("\frac{1}{2}mv^2" → "½mv²"). Never throws. */
export function latexToUnicode(tex: string, opts: UnicodeOptions = {}): string {
  try {
    const out = tidy(render(parseLatex(tex), opts));
    return out || tex;
  } catch {
    return tex;
  }
}

/**
 * Whole text with every math span replaced by readable Unicode. Display math is put on its own
 * line(s). Text without math is returned unchanged (only `\$` becomes `$`).
 */
export function mathToPlainText(text: string): string {
  if (!mayContainMath(text)) return text;
  const segments = splitMath(text);
  let out = '';
  let afterDisplay = false;
  for (const seg of segments) {
    if (seg.kind === 'text') out += afterDisplay ? seg.text.replace(/^[ \t]*\n/, '') : seg.text;
    afterDisplay = seg.kind === 'math' && seg.display;
    if (seg.kind === 'text') continue;
    if (!seg.display) out += latexToUnicode(seg.tex);
    else {
      const body = latexToUnicode(seg.tex, { display: true });
      const before = out.length && !out.endsWith('\n') ? '\n' : '';
      out += `${before}${body}\n`;
    }
  }
  return out.replace(/\n{3,}/g, '\n\n').replace(/\n$/, text.endsWith('\n') ? '\n' : '');
}
