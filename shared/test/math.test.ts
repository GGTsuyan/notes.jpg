import { describe, expect, it } from 'vitest';
import {
  chemToLatex,
  hasMath,
  isMathTree,
  latexToUnicode,
  mathmlToTree,
  mathToPlainText,
  mathTreeText,
  parseLatex,
  repairLatexEscapes,
  repairMathDelimiters,
  splitMath,
  wrapBareLatex,
} from '../src/index.js';

const kinds = (text: string) =>
  splitMath(text).map((s) =>
    s.kind === 'text' ? `T:${s.text}` : `${s.display ? 'D' : 'I'}:${s.tex}`,
  );

describe('splitMath', () => {
  it('finds inline and display math', () => {
    expect(kinds('Speed $v = \\frac{d}{t}$ in m/s')).toEqual([
      'T:Speed ',
      'I:v = \\frac{d}{t}',
      'T: in m/s',
    ]);
    expect(kinds('Solution:\n$$a = 2.78$$\nAnswer')).toEqual([
      'T:Solution:\n',
      'D:a = 2.78',
      'T:\nAnswer',
    ]);
    expect(kinds('$$\na = b\n+ c\n$$')).toEqual(['D:a = b\n+ c']);
  });

  it('accepts \\( \\) and \\[ \\] delimiters', () => {
    expect(kinds('so \\(x^2\\) and \\[y = 1\\]')).toEqual(['T:so ', 'I:x^2', 'T: and ', 'D:y = 1']);
  });

  it('keeps money as text', () => {
    for (const text of [
      'It costs $5.',
      'Between $5 and $10 per kilo',
      '$5-$10',
      'Price $10; formula later',
      'Bayad: ₱500 at $3 each',
      '$ 5 and 6 $',
      'US$20 vs $30',
    ]) {
      expect(hasMath(text), text).toBe(false);
      expect(
        splitMath(text)
          .map((s) => (s.kind === 'text' ? s.text : ''))
          .join(''),
      ).toBe(text);
    }
    // Money next to real math.
    expect(kinds('$10 tip and $x^2$')).toEqual(['T:$10 tip and ', 'I:x^2']);
  });

  it('treats \\$ as a literal dollar sign', () => {
    expect(kinds('Kit: \\$5 (₱280)')).toEqual(['T:Kit: $5 (₱280)']);
    expect(kinds('$a + \\$b$')).toEqual(['I:a + \\$b']);
  });

  it('leaves unclosed and empty delimiters as text', () => {
    expect(hasMath('$x^2 never closed')).toBe(false);
    expect(hasMath('$$ $$')).toBe(false);
    expect(hasMath('$$\\frac{1}{2}')).toBe(false);
    expect(hasMath('a $\nb$')).toBe(false); // inline math stays on one line
  });

  it('returns text without $ unchanged and allocation-free', () => {
    const plain =
      'Ang mitochondria ay powerhouse ng cell.\n- identification\n- provisions (Art. 3)';
    expect(splitMath(plain)).toEqual([{ kind: 'text', text: plain }]);
    expect(mathToPlainText(plain)).toBe(plain);
    expect(splitMath('')).toEqual([]);
  });
});

describe('latexToUnicode', () => {
  const cases: Array<[string, string]> = [
    ['\\frac{1}{2}mv^2', '½mv²'],
    ['a = g(\\sin\\theta - \\mu_k \\cos\\theta)', 'a = g(sin θ − μₖ cos θ)'],
    ['9.81\\ \\mathrm{m/s^2}', '9.81 m/s²'],
    ['x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', 'x = (−b ± √(b² − 4ac))/2a'],
    ['\\int_0^2 3x^2\\,dx = \\left[x^3\\right]_0^2 = 8', '∫₀² 3x² dx = [x³]₀² = 8'],
    ['\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}', '∑ₖ₌₁ⁿ k = (n(n+1))/2'],
    ['\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1', 'lim(x → 0) (sin x)/x = 1'],
    ['\\frac{dy}{dx}', 'dy/dx'],
    ['\\sqrt[3]{27} = 3', '∛27 = 3'],
    ['\\mathrm{H_2SO_4 \\rightarrow 2H^+ + SO_4^{2-}}', 'H₂SO₄ → 2H⁺ + SO₄²⁻'],
    ['\\mathrm{N_2 + 3H_2 \\rightleftharpoons 2NH_3}', 'N₂ + 3H₂ ⇌ 2NH₃'],
    ['\\ce{H2SO4 -> 2H+ + SO4^2-}', 'H₂SO₄ → 2H⁺ + SO₄²⁻'],
    ['30^{\\circ}', '30°'],
    ['M = 9\\ \\mathrm{kN \\cdot m}', 'M = 9 kN · m'],
    ['\\Delta x \\approx 0.5', 'Δx ≈ 0.5'],
    ['v_{max}', 'vₘₐₓ'],
    ['F_T', 'F_T'],
    ['\\vec{F} = 3\\hat{i}', 'F\u20D7 = 3i\u0302'],
  ];
  it.each(cases)('%s → %s', (tex, expected) => {
    expect(latexToUnicode(tex)).toBe(expected);
  });

  it('puts matrices and aligned steps on their own lines in display mode', () => {
    expect(
      latexToUnicode('\\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}', { display: true }),
    ).toBe('[1 2]\n[3 4]');
    expect(latexToUnicode('\\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}')).toBe('[1 2; 3 4]');
    expect(
      latexToUnicode('\\begin{aligned} a &= 9.81(0.5) \\\\ &= 4.9 \\end{aligned}', {
        display: true,
      }),
    ).toBe('a = 9.81(0.5)\n= 4.9');
  });

  it('never throws on malformed or hostile input', () => {
    const inputs = [
      '\\frac{1}{',
      '}}}{{{',
      '\\left( x',
      'x^',
      '_',
      '\\begin{matrix} 1 & 2',
      '\\end{matrix}',
      '\\sqrt[',
      '{'.repeat(5000),
      '\\frac'.repeat(2000),
      '^'.repeat(3000),
      '\\',
      '\\unknowncommand{x}',
    ];
    for (const input of inputs) {
      expect(() => latexToUnicode(input)).not.toThrow();
      expect(() => parseLatex(input)).not.toThrow();
      expect(typeof latexToUnicode(input)).toBe('string');
    }
  });
});

describe('mathToPlainText', () => {
  it('converts every math span and puts display math on its own line', () => {
    expect(
      mathToPlainText('Given: $m = 12\\ \\mathrm{kg}$\n$$a = \\frac{F}{m}$$\nAnswer: \\$5'),
    ).toBe('Given: m = 12 kg\na = F/m\nAnswer: $5');
  });
});

describe('broken display delimiters', () => {
  // Seen from the real reader: "$$…$|" instead of "$$…$$".
  const broken = '$$n = \\frac{m}{M}$|\n\nCalc 1\n$$\\int x\\,dx$$\nAng derivative';

  it('never pairs across a blank line, so one broken equation does not shift the rest', () => {
    expect(kinds(broken)).toEqual([
      'T:$$n = \\frac{m}{M}$|\n\nCalc 1\n',
      'D:\\int x\\,dx',
      'T:\nAng derivative',
    ]);
  });

  it('repairs a display line that ends in $ or $|', () => {
    expect(repairMathDelimiters(broken)).toBe(
      '$$n = \\frac{m}{M}$$\n\nCalc 1\n$$\\int x\\,dx$$\nAng derivative',
    );
    expect(repairMathDelimiters('$$x = 1$')).toBe('$$x = 1$$');
    for (const ok of ['$$a$$', 'price $$5 and $3', 'no math', '$$a$$ and $b$']) {
      expect(repairMathDelimiters(ok)).toBe(ok);
    }
  });
});

describe('wrapBareLatex', () => {
  it('adds $…$ to a short field that is only LaTeX', () => {
    expect(wrapBareLatex('\\lambda = \\frac{v}{f}')).toBe('$\\lambda = \\frac{v}{f}$');
    expect(wrapBareLatex('v = 10\\ \\mathrm{m/s}')).toBe('$v = 10\\ \\mathrm{m/s}$');
  });

  it('leaves prose, delimited math and plain text alone', () => {
    for (const text of [
      'Use \\frac for fractions in LaTeX',
      'Ang \\theta ay ginagamit sa angle',
      '$x^2$',
      '\\(x\\)',
      'plain text',
      'C:\\Users\\notes folder path',
      'line one\n\\frac{1}{2}',
    ]) {
      expect(wrapBareLatex(text)).toBe(text);
    }
  });
});

describe('repairLatexEscapes', () => {
  it('restores backslashes a JSON escape swallowed', () => {
    expect(repairLatexEscapes('$\frac{1}{2}$')).toBe('$\\frac{1}{2}$');
    expect(repairLatexEscapes('$\theta = 30^{\\circ}$ and $\times$')).toBe(
      '$\\theta = 30^{\\circ}$ and $\\times$',
    );
    expect(repairLatexEscapes('$\beta$')).toBe('$\\beta$');
    expect(repairLatexEscapes('lim_{x \to 0}')).toBe('lim_{x \\to 0}');
    // \n and \r only inside math.
    expect(repairLatexEscapes('$\nu = 2$ and $\rho$')).toBe('$\\nu = 2$ and $\\rho$');
  });

  it('leaves real tabs and line breaks alone', () => {
    expect(repairLatexEscapes('Line one\nuna pa\tcolumn')).toBe('Line one\nuna pa\tcolumn');
    expect(repairLatexEscapes('no math here')).toBe('no math here');
  });
});

describe('chemToLatex', () => {
  it('turns a small mhchem formula into LaTeX', () => {
    expect(chemToLatex('2H2 + O2 -> 2H2O')).toBe(
      '2\\mathrm{H_{2}} + \\mathrm{O_{2}} \\rightarrow 2\\mathrm{H_{2}O}',
    );
    expect(latexToUnicode(`\\ce{Fe3+ + 3OH- -> Fe(OH)3(s)}`)).toBe('Fe³⁺ + 3OH⁻ → Fe(OH)₃(s)');
  });
});

describe('mathmlToTree', () => {
  it('keeps MathML and allowlisted attributes only', () => {
    const tree = mathmlToTree(
      '<math display="block"><semantics><mrow><mi style="color:red" class="x" onclick="evil()">x</mi><mo stretchy="false">=</mo><mfrac><mn>1</mn><mn>2</mn></mfrac><a href="javascript:x">l</a><script>bad()</script></mrow><annotation encoding="application/x-tex">x=\\frac12</annotation></semantics></math>',
    );
    expect(tree).toEqual([
      'math',
      { display: 'block' },
      [
        'mrow',
        {},
        ['mi', {}, 'x'],
        ['mo', { stretchy: 'false' }, '='],
        ['mfrac', {}, ['mn', {}, '1'], ['mn', {}, '2']],
        'l',
        'bad()',
      ],
    ]);
    expect(isMathTree(tree)).toBe(true);
    expect(mathTreeText(tree!)).toBe('x=12lbad()');
  });

  it('decodes entities and rejects non-math markup', () => {
    expect(mathmlToTree('<math><mo>&lt;</mo><mi>&#x3B8;</mi></math>')).toEqual([
      'math',
      {},
      ['mo', {}, '<'],
      ['mi', {}, 'θ'],
    ]);
    expect(mathmlToTree('<div>no</div>')).toBeNull();
    expect(mathmlToTree('')).toBeNull();
  });

  it('isMathTree rejects anything outside the allowlist', () => {
    expect(isMathTree(['script', {}])).toBe(false);
    expect(isMathTree(['mi', { style: 'x' }, 'a'])).toBe(false);
    expect(isMathTree(['mi', { mathvariant: 'normal' }, 'a'])).toBe(true);
    expect(isMathTree('x')).toBe(false);
  });
});
