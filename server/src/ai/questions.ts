/** Verbs that often start an explanation: "makes proteins" says what something does. */
export const DOES =
  /^(?:controls?|holds?|makes?|stores?|turns?|decides?|helps?|carr(?:y|ies)|protects?|gives?|keeps?|shows?|moves?|converts?|changes?|produces?|captures?|absorbs?|breaks?|allows?|contains?|uses?|forms?|causes?|sends?|brings?|takes?|transports?|supports?|connects?|cleans?|removes?|releases?|provides?|regulates?|digests?|pumps?|measures?|removes?|covers?|joins?|separates?|explains?|describes?|led|leads?|wrote|founded|discovered|invented)\b/i;

/** A sentence with its most telling word left out: a number, a word of the notes, a long word. */
export function blankOut(
  sentence: string,
  terms: readonly string[],
): { front: string; back: string } | null {
  const words = sentence.split(/\s+/);
  if (words.length < 5 || words.length > 30 || /\[unclear\]|[$_=→]/.test(sentence)) return null;
  const plain = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  const pick = (ok: (word: string, i: number) => boolean) =>
    words.findLast((w, i) => ok(plain(w), i));
  const isTerm = new Set(terms.map((t) => t.toLowerCase()));
  const found =
    pick((w) => /^\d[\d,.]*$/.test(w)) ??
    pick((w, i) => i > 0 && isTerm.has(w.toLowerCase())) ??
    pick((w, i) => i > 0 && w.length >= 6 && !/(?:ly|ing)$/.test(w)) ??
    pick((w, i) => i > 0 && w.length >= 5);
  if (!found) return null;
  const back = plain(found);
  const at = words.lastIndexOf(found);
  const front = words.map((w, i) => (i === at ? w.replace(back, '_____') : w)).join(' ');
  return { front: `Fill in the blank: “${front}”`, back };
}

export const lowerFirst = (s: string) =>
  /^\p{Lu}\p{Ll}/u.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s;

/**
 * The right answer among up to three others, or null when there are not two others. Its place
 * changes from question to question, without a pattern, but is the same every time.
 */
export function choicesFor(question: string, right: string, others: readonly string[], n: number) {
  const known = new Set([right.toLowerCase()]);
  const wrong = others.filter((o) => {
    const key = o.toLowerCase();
    return !known.has(key) && known.add(key);
  });
  if (wrong.length < 2) return null;
  const count = Math.min(3, wrong.length);
  const from = n % (wrong.length - count + 1);
  const choices = wrong.slice(from, from + count);
  const answerIndex = [...question].reduce((sum, c) => sum + c.charCodeAt(0), n) % (count + 1);
  choices.splice(answerIndex, 0, right);
  return { choices, answerIndex };
}

/** A line that is only a formula. */
const FORMULA = /^\$[^$]+\$$/;
/** A line that says what a letter is: "x = 6". */
const RESULT = /^\$[a-z]=-?(?:[\d.,]+|\\frac\{-?\d+\}\{\d+\})\$$/;

/**
 * Worked solutions: equations under each other with one unknown, down to "x = 6". A list of
 * different formulas has more letters, so it is not one.
 */
export function solutionsIn(lines: readonly string[]): string[][] {
  const found: string[][] = [];
  let steps: string[] = [];
  let unknown = '';
  lines.forEach((line, i) => {
    const letters = line.replace(/\\[A-Za-z]+/g, '').match(/[A-Za-z]/g) ?? [];
    const letter = new Set(letters).size === 1 ? letters[0]! : '';
    if (!FORMULA.test(line) || !line.includes('=') || !letter) {
      steps = [];
      return;
    }
    if (letter !== unknown) steps = [];
    unknown = letter;
    steps.push(line);
    // "x = 12/2" can still be followed by "x = 6".
    if (!RESULT.test(line) || RESULT.test(lines[i + 1] ?? '')) return;
    if (steps.length >= 2) found.push(steps);
    steps = [];
  });
  return found;
}
