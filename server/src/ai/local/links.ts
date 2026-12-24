/** What an arrow or a line of a drawing connects. */
export interface DrawnLink {
  from: string;
  to: string;
  kind: 'arrow' | 'both' | 'line';
}

const SIGN = { arrow: '→', both: '↔', line: '—' } as const;

/** Starts the line with the labels of a drawing. */
export const PARTS_LABEL = 'Labels on the drawing';

/** "A → B → C" for steps that follow each other, one line for each other link. */
export function linkLines(links: readonly DrawnLink[]): string[] {
  const left = [...links];
  const out: string[] = [];
  const isStep = (l: DrawnLink) =>
    l.kind === 'arrow' && links.filter((o) => o.from === l.from).length === 1;
  while (left.length > 0) {
    // Start where nothing leads to; in a circle, anywhere.
    const start = left.find((l) => !links.some((o) => o.to === l.from)) ?? left[0]!;
    left.splice(left.indexOf(start), 1);
    let line = `${start.from} ${SIGN[start.kind]} ${start.to}`;
    let last = start;
    while (isStep(last)) {
      const next = left.find((l) => l.from === last.to && isStep(l));
      if (!next) break;
      left.splice(left.indexOf(next), 1);
      line += ` ${SIGN.arrow} ${next.to}`;
      last = next;
    }
    out.push(line);
  }
  return out;
}
