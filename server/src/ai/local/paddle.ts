import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readingOrder } from './layout.js';
import type { DrawnLink, OcrRequest, OcrResponse, PlacedLine, ReadPage } from './ocr-process.js';
import type { OcrFn, OcrResult, OcrWord } from './read.js';

/** Running from TypeScript sources (tsx / vitest) rather than the compiled dist? */
const FROM_SOURCE = import.meta.url.endsWith('.ts');

/**
 * On real handwriting nearly every word below 55 was right or one letter off, so it helps more to
 * show it than to hide it. Below this, words are guesses.
 */
const UNCLEAR_BELOW = 35;

const CJK = /[\u2e80-\u9fff\uac00-\ud7af]/;

/** On a page in Latin letters, a few Chinese characters are drawings and arrows read as text. */
export function withoutStrayMarks(lines: readonly PlacedLine[]): PlacedLine[] {
  const letters = lines.flatMap((l) => l.words.map((w) => w.text)).join('');
  const cjk = [...letters].filter((c) => CJK.test(c)).length;
  const latin = cjk < 0.1 * letters.length;
  return lines.flatMap((line) => {
    const words = line.words.filter((w) => !latin || !CJK.test(w.text));
    // A lone bracket or dash is a piece of a drawing too.
    return words.some((w) => /[\p{L}\p{N}→]/u.test(w.text)) ? [{ ...line, words }] : [];
  });
}

/** The page straightened: the tilt most of its text has is taken out of the positions. */
function straighten(lines: readonly PlacedLine[]) {
  const angles = lines.map((l) => l.box.angle).sort((a, b) => a - b);
  const tilt = angles[Math.floor(angles.length / 2)] ?? 0;
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  return lines.map((line) => {
    const { cx, cy, w, h } = line.box;
    const [x, y] = [cx * cos + cy * sin, cy * cos - cx * sin];
    // The boxes have a margin around the letters; neighbouring lines would overlap with it.
    const [halfW, halfH] = [Math.max(1, w / 2 - 0.2 * h), 0.3 * h];
    return {
      line,
      words: line.words.length,
      x0: x - halfW,
      x1: x + halfW,
      y0: y - halfH,
      y1: y + halfH,
    };
  });
}

const SIGN = { arrow: '→', both: '↔', line: '—' } as const;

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

/** What the engine found on a page, as text in reading order. */
export function pageText({ lines, links, parts }: ReadPage): OcrResult {
  const result = toText(lines);
  const drawn = [
    ...linkLines(links),
    ...(parts.length > 0 ? [`Labels on the drawing: ${parts.join(', ')}`] : []),
  ];
  return { ...result, text: [result.text, ...drawn].filter(Boolean).join('\n'), links };
}

/** The lines the engine found, as text in reading order. */
export function toText(lines: readonly PlacedLine[]): OcrResult {
  const words: OcrWord[] = [];
  const text = readingOrder(straighten(withoutStrayMarks(lines))).map(({ parts }) =>
    parts
      .map(({ line, gap }) => {
        words.push(...line.words);
        return gap + line.words.map((w) => w.text).join(' ');
      })
      .join(''),
  );
  return { text: text.join('\n'), words, unclearBelow: UNCLEAR_BELOW };
}

const SCRIPT = fileURLToPath(
  new URL(FROM_SOURCE ? './ocr-process.ts' : './ocr-process.js', import.meta.url),
);

/**
 * glibc keeps freed blocks for itself, and lines of many widths fragment them: without these the
 * process grows past what a 512 MB server has (D100). No other variable is passed on: the
 * engine has no use for the server's keys.
 */
const MEMORY_ENV = {
  MALLOC_ARENA_MAX: '1',
  MALLOC_MMAP_THRESHOLD_: '65536',
  MALLOC_TRIM_THRESHOLD_: '65536',
};
const childEnv = (): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(
    ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'SystemRoot', 'LD_LIBRARY_PATH', 'NODE_ENV']
      .filter((name) => process.env[name] !== undefined)
      .map((name) => [name, process.env[name]]),
  ),
  ...MEMORY_ENV,
});

/**
 * The built-in reader's main engine: PaddleOCR in a process of its own (D100). One process serves
 * a whole upload; `close()` ends it, also in the middle of a page.
 */
export class PaddleSession {
  private child: ChildProcess | undefined;
  private nextId = 1;

  private start(): ChildProcess {
    return fork(SCRIPT, [], {
      env: childEnv(),
      execArgv: FROM_SOURCE ? ['--import', 'tsx', '--conditions=source'] : [],
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
  }

  readonly read: OcrFn = async (image, { signal, budgetMs } = {}) => {
    signal?.throwIfAborted();
    const child = (this.child ??= this.start());
    const id = this.nextId++;
    const page = await new Promise<ReadPage>((resolve, reject) => {
      const settle = (then: () => void) => {
        child.off('message', onMessage);
        child.off('error', onError);
        child.off('exit', onExit);
        signal?.removeEventListener('abort', onAbort);
        then();
      };
      const onMessage = (message: unknown) => {
        const response = message as OcrResponse;
        if (response.id !== id) return;
        settle(() => (response.ok ? resolve(response) : reject(new Error(response.message))));
      };
      const onError = (err: Error) => settle(() => reject(err));
      const onExit = (code: number | null, by: string | null) =>
        settle(() => reject(new Error(`The reading process stopped (${code ?? by})`)));
      const onAbort = () => settle(() => reject(signal!.reason as Error));
      child.on('message', onMessage);
      child.on('error', onError);
      child.on('exit', onExit);
      signal?.addEventListener('abort', onAbort, { once: true });
      const request: OcrRequest = { id, image, ...(budgetMs === undefined ? {} : { budgetMs }) };
      child.send(request, (err) => {
        if (err) onError(err);
      });
    });
    return pageText(page);
  };

  async close(): Promise<void> {
    const { child } = this;
    this.child = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    // A process that fails while it is being stopped has nobody left to tell.
    child.on('error', () => {});
    if (child.pid === undefined) return;
    const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.kill('SIGKILL');
    await gone;
  }
}
