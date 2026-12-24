import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  LevelFormat,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  Tab,
  TabStopType,
  TextRun,
  WidthType,
  type IParagraphOptions,
  type ParagraphChild,
} from 'docx';
import { mayContainMath, splitMath, type MindMapNode, type StudyData } from '@notes-jpg/shared';
import { latexToWordMath } from './omml.js';
import { THEME, hex, summaryLine } from './theme.js';
import { readZip } from './zip-read.js';
import { writeZip } from './zip.js';

/**
 * Editable Word document (Phase 6) built with the `docx` package: genuine OOXML, no templates.
 * Text goes through {@link xmlSafe} so characters XML 1.0 forbids (C0 controls, lone surrogates,
 * U+FFFE/U+FFFF) can never make the document unreadable; everything else (Filipino, CJK, emoji)
 * is kept as-is — Word substitutes fonts itself. Math written as `$…$` / `$$…$$` becomes native,
 * editable Word equations (D94, `omml.ts`); display equations get their own centred paragraph.
 *
 * Every paragraph uses a named Word style (D106): the built-in Title, Subtitle and Heading 1–3
 * plus a few of our own ({@link STYLES}), so a student can restyle the whole file in Word by
 * changing a style. The font stays Calibri: the app's face is not on students' computers.
 */

/** Removes characters that are not allowed in XML 1.0 documents. */
export function xmlSafe(text: string): string {
  return (
    text
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex -- stripping XML-illegal control characters is the point
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
      .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
  );
}

const LETTERS = 'ABCDEF';
const FONT = 'Calibri';
const INK = hex(THEME.ink);
const MUTED = hex(THEME.muted);
const SUBTLE = hex(THEME.subtle);

/** Page size and margins in twentieths of a point (A4, 22 mm at the sides). */
const PAGE = { width: 11906, height: 16838 };
const MARGIN = { top: 1134, bottom: 1134, left: 1247, right: 1247, footer: 567 };
const CONTENT_WIDTH = PAGE.width - MARGIN.left - MARGIN.right;
const NUM_INDENT = 420;
const CHOICE_INDENT = NUM_INDENT + 360;

/** Ids of our own paragraph styles. */
const STYLES = {
  brand: 'NotesBrand',
  details: 'NotesDetails',
  check: 'NotesCheck',
  bullet: 'NotesBullet',
  mapBranch: 'NotesMapBranch',
  tableHead: 'NotesTableHead',
  tableText: 'NotesTableText',
  question: 'NotesQuestion',
  choice: 'NotesChoice',
  answer: 'NotesAnswer',
  explanation: 'NotesExplanation',
  source: 'NotesSource',
  footer: 'NotesFooter',
} as const;
type StyleId = (typeof STYLES)[keyof typeof STYLES];
const BULLETS = 'notes-bullets';

/** Runs for a text that may contain line breaks. */
function runs(
  text: string,
  opts: { bold?: boolean; italics?: boolean; color?: string; size?: number } = {},
) {
  return xmlSafe(text)
    .split('\n')
    .map((line, i) => new TextRun({ text: line, break: i > 0 ? 1 : undefined, ...opts }));
}

type RunOpts = { bold?: boolean; italics?: boolean; color?: string; size?: number };

/**
 * Runs with math: inline `$…$` becomes an inline Word equation; a display equation inside a run
 * list (table cells, bullets) goes on its own line. Text without math gives exactly {@link runs}.
 */
function rich(text: string, opts: RunOpts = {}): ParagraphChild[] {
  if (!mayContainMath(text)) return runs(text, opts);
  const out: ParagraphChild[] = [];
  for (const seg of splitMath(xmlSafe(text))) {
    if (seg.kind === 'text') {
      if (seg.text) out.push(...runs(seg.text, opts));
    } else if (!seg.display) out.push(...latexToWordMath(seg.tex, false));
    else
      latexToWordMath(seg.tex, true).forEach((m) => {
        if (out.length) out.push(new TextRun({ text: '', break: 1 }));
        out.push(m);
      });
  }
  return out;
}

/**
 * Paragraphs for a text that may hold display equations: prose stays in one paragraph, each
 * display equation line becomes its own centred paragraph.
 */
function paras(text: string, opts: IParagraphOptions = {}, run: RunOpts = {}): Paragraph[] {
  if (!mayContainMath(text) || !splitMath(text).some((s) => s.kind === 'math' && s.display))
    return [para(text, opts, run)];
  const out: Paragraph[] = [];
  let prose = '';
  const flush = () => {
    const t = prose.replace(/^\s*\n|\n\s*$/g, '');
    if (t.trim()) out.push(para(t, opts, run));
    prose = '';
  };
  for (const seg of splitMath(text)) {
    if (seg.kind === 'text') prose += seg.text;
    else if (!seg.display) prose += seg.raw;
    else {
      flush();
      for (const m of latexToWordMath(seg.tex, true)) {
        out.push(
          new Paragraph({
            children: [m],
            alignment: AlignmentType.CENTER,
            spacing: { after: 60 },
          }),
        );
      }
    }
  }
  flush();
  return out;
}

const styled = (style: StyleId, opts: IParagraphOptions = {}): IParagraphOptions => ({
  style,
  ...opts,
});

function para(text: string, opts: IParagraphOptions = {}, run: RunOpts = {}): Paragraph {
  return new Paragraph({ ...opts, children: rich(text, run) });
}

/** A paragraph that starts with fixed marks ("1", "B"), each followed by a tab. */
function marked(marks: Array<[string, RunOpts]>, text: string, opts: IParagraphOptions) {
  return new Paragraph({
    ...opts,
    children: [
      ...marks.map(([mark, run]) => new TextRun({ children: [mark, new Tab()], ...run })),
      ...rich(text),
    ],
  });
}

function heading(
  text: string,
  level: (typeof HeadingLevel)[keyof typeof HeadingLevel],
  pageBreakBefore = false,
) {
  return new Paragraph({ children: rich(text), heading: level, pageBreakBefore });
}

function bullet(text: string, level = 0) {
  return para(text, styled(STYLES.bullet, { numbering: { reference: BULLETS, level } }));
}

const line = (color: string, size = 4) => ({ style: BorderStyle.SINGLE, size, color: hex(color) });
const NO_LINE = { style: BorderStyle.NONE, size: 0, color: 'auto' };

/** A table with hairlines between the rows only; the header row repeats on every page. */
function table(header: string[], rows: string[][], widths: number[], boldFirst = false): Table {
  const cell = (text: string, i: number, head: boolean) =>
    new TableCell({
      width: { size: widths[i]!, type: WidthType.PERCENTAGE },
      margins: { top: 90, bottom: 90, left: i === 0 ? 0 : 140, right: 140 },
      ...(head ? { borders: { bottom: line(THEME.lineStrong, 6) } } : {}),
      children: [
        para(text, styled(head ? STYLES.tableHead : STYLES.tableText), {
          bold: !head && boldFirst && i === 0 ? true : undefined,
        }),
      ],
    });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: widths.map((w) => Math.round((CONTENT_WIDTH * w) / 100)),
    borders: {
      top: NO_LINE,
      left: NO_LINE,
      right: NO_LINE,
      insideVertical: NO_LINE,
      bottom: line(THEME.line),
      insideHorizontal: line(THEME.line),
    },
    rows: [
      new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: header.map((h, i) => cell(h, i, true)),
      }),
      ...rows.map(
        (r) => new TableRow({ cantSplit: true, children: r.map((t, i) => cell(t, i, false)) }),
      ),
    ],
  });
}

function outline(root: MindMapNode): Paragraph[] {
  const out: Paragraph[] = [heading(root.label, HeadingLevel.HEADING_2)];
  const stack: Array<{ node: MindMapNode; depth: number }> = root.children
    .map((node) => ({ node, depth: 0 }))
    .reverse();
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    if (depth === 0)
      out.push(para(node.label, styled(STYLES.mapBranch, { keepNext: node.children.length > 0 })));
    else out.push(bullet(node.label, Math.min(depth - 1, 3)));
    for (let i = node.children.length - 1; i >= 0; i--)
      stack.push({ node: node.children[i]!, depth: depth + 1 });
  }
  return out;
}

/** Builds the document body. */
function buildChildren(data: StudyData): Array<Paragraph | Table> {
  const c: Array<Paragraph | Table> = [];
  c.push(para('notes.jpg', styled(STYLES.brand)));
  c.push(new Paragraph({ children: runs(data.title), heading: HeadingLevel.TITLE }));
  if (data.subject?.trim()) c.push(para(data.subject, { style: 'Subtitle' }));
  c.push(para(summaryLine(data), styled(STYLES.details)));

  const unsure = data.pages.filter((p) => p.confidence !== 'high' || p.unclearSegments.length > 0);
  if (data.warnings.length || unsure.length) {
    const check = styled(STYLES.check);
    c.push(
      new Paragraph({
        ...check,
        keepNext: true,
        children: runs('Check against your notes', { bold: true, color: INK }),
      }),
    );
    const pageNo = new Map(data.pages.map((p, i) => [p.id, i + 1]));
    for (const w of data.warnings) {
      const n = w.pageId ? pageNo.get(w.pageId) : undefined;
      const text = n ? `Page ${n}: ${w.message}` : w.message;
      c.push(new Paragraph({ ...check, children: runs(text) }));
    }
    for (const p of unsure) {
      const text = `Page ${data.pages.indexOf(p) + 1} (${p.sourceName}) was read with ${p.confidence} confidence.`;
      c.push(new Paragraph({ ...check, children: runs(text) }));
    }
  }

  if (data.topics.length) {
    c.push(heading('Topics', HeadingLevel.HEADING_1));
    data.topics.forEach((t, i) => {
      c.push(heading(`${i + 1}. ${t.title}`, HeadingLevel.HEADING_2));
      if (t.summary.trim()) c.push(...paras(t.summary));
      for (const k of t.keyPoints) c.push(bullet(k));
    });
  }

  if (data.definitions.length) {
    c.push(heading('Definitions', HeadingLevel.HEADING_1));
    c.push(
      table(
        ['Term', 'Definition'],
        data.definitions.map((d) => [d.term, d.definition]),
        [30, 70],
        true,
      ),
    );
  }

  if (data.flashcards.length) {
    c.push(heading('Flashcards', HeadingLevel.HEADING_1));
    c.push(
      table(
        ['#', 'Question', 'Answer'],
        data.flashcards.map((f, i) => [String(i + 1), f.front, f.back]),
        [6, 47, 47],
      ),
    );
  }

  const mm = data.mindMap;
  if (mm.children.length || mm.label.trim()) {
    c.push(heading('Mind map', HeadingLevel.HEADING_1));
    c.push(...outline(mm));
  }

  if (data.quiz.length) {
    c.push(heading('Quiz', HeadingLevel.HEADING_1, true));
    data.quiz.forEach((q, i) => {
      c.push(marked([[`${i + 1}.`, {}]], q.question, styled(STYLES.question)));
      // Every choice but the last is kept with the next one, so a question is never split.
      q.choices.forEach((choice, j) =>
        c.push(
          marked(
            [[`${LETTERS[j]}.`, { color: SUBTLE }]],
            choice,
            styled(STYLES.choice, { keepNext: j < q.choices.length - 1 }),
          ),
        ),
      );
    });
    c.push(heading('Answer key', HeadingLevel.HEADING_1, true));
    data.quiz.forEach((q, i) => {
      const explained = q.explanation.trim() !== '';
      c.push(
        marked(
          [
            [`${i + 1}.`, { color: SUBTLE }],
            [LETTERS[q.answerIndex] ?? '?', { bold: true }],
          ],
          q.choices[q.answerIndex] ?? '',
          styled(STYLES.answer, { keepNext: explained }),
        ),
      );
      if (explained) c.push(...paras(q.explanation, styled(STYLES.explanation)));
    });
  }

  const pages = data.pages.filter((p) => p.extractedText.trim());
  if (pages.length) {
    c.push(heading('Original text', HeadingLevel.HEADING_1, true));
    data.pages.forEach((p, i) => {
      if (!p.extractedText.trim()) return;
      c.push(heading(`Page ${i + 1} · ${p.sourceName}`, HeadingLevel.HEADING_3));
      for (const seg of p.unclearSegments)
        c.push(
          para(`Unclear: ${seg}`, styled(STYLES.source, { keepNext: true }), { italics: true }),
        );
      c.push(...paras(p.extractedText, styled(STYLES.source)));
    });
  }
  return c;
}

/** The styles students see in Word's style list. Sizes are in half-points. */
function documentStyles() {
  const own = (id: StyleId, name: string, run: RunOpts, paragraph: IParagraphOptions = {}) => ({
    id,
    name,
    basedOn: 'Normal',
    quickFormat: true,
    run,
    paragraph,
  });
  const box = { ...line(THEME.sunken), space: 8 };
  const headingStyle = (size: number, before: number, after: number) => ({
    run: { font: FONT, size, bold: true, color: INK },
    paragraph: { spacing: { before, after }, keepNext: true, keepLines: true },
  });
  return {
    default: {
      document: {
        run: { font: FONT, size: 22, color: INK },
        paragraph: { spacing: { after: 120, line: 276, lineRule: LineRuleType.AUTO } },
      },
      title: {
        run: { font: FONT, size: 52, bold: true, color: INK, characterSpacing: -10 },
        paragraph: {
          spacing: { before: 0, after: 60, line: 240, lineRule: LineRuleType.AUTO },
          keepNext: true,
        },
      },
      heading1: {
        ...headingStyle(34, 440, 160),
        paragraph: {
          ...headingStyle(34, 440, 160).paragraph,
          border: { bottom: { ...line(THEME.lineStrong), space: 5 } },
        },
      },
      heading2: headingStyle(25, 260, 60),
      heading3: headingStyle(22, 240, 60),
    },
    paragraphStyles: [
      {
        id: 'Subtitle',
        name: 'Subtitle',
        basedOn: 'Normal',
        next: 'Normal',
        quickFormat: true,
        run: { size: 26, color: MUTED },
        paragraph: { spacing: { after: 60 } },
      },
      own(STYLES.brand, 'Notes brand', { bold: true, size: 21 }, { spacing: { after: 320 } }),
      own(
        STYLES.details,
        'Notes details',
        { size: 19, color: SUBTLE },
        { spacing: { after: 280 } },
      ),
      own(
        STYLES.check,
        'Notes check',
        { size: 19, color: MUTED },
        {
          spacing: { after: 40 },
          indent: { left: 180, right: 180 },
          shading: { type: 'clear', color: 'auto', fill: hex(THEME.sunken) },
          border: { top: box, bottom: box, left: box, right: box },
        },
      ),
      own(STYLES.bullet, 'Notes bullet', {}, { spacing: { after: 50 } }),
      own(
        STYLES.mapBranch,
        'Notes map branch',
        { bold: true },
        { spacing: { before: 120, after: 50 } },
      ),
      own(
        STYLES.tableHead,
        'Notes table head',
        { bold: true, size: 19, color: MUTED },
        { spacing: { after: 0 }, keepNext: true },
      ),
      own(
        STYLES.tableText,
        'Notes table text',
        { size: 21 },
        { spacing: { after: 0, line: 264, lineRule: LineRuleType.AUTO } },
      ),
      own(
        STYLES.question,
        'Notes question',
        { bold: true },
        {
          spacing: { before: 220, after: 60 },
          indent: { left: NUM_INDENT, hanging: NUM_INDENT },
          keepNext: true,
          keepLines: true,
        },
      ),
      own(
        STYLES.choice,
        'Notes choice',
        {},
        {
          spacing: { after: 30 },
          indent: { left: CHOICE_INDENT, hanging: CHOICE_INDENT - NUM_INDENT },
          keepLines: true,
        },
      ),
      own(
        STYLES.answer,
        'Notes answer',
        {},
        {
          spacing: { before: 120, after: 0 },
          indent: { left: CHOICE_INDENT, hanging: CHOICE_INDENT },
          tabStops: [{ type: TabStopType.LEFT, position: NUM_INDENT }],
          keepLines: true,
        },
      ),
      own(
        STYLES.explanation,
        'Notes explanation',
        { size: 20, color: MUTED },
        { spacing: { after: 0 }, indent: { left: CHOICE_INDENT } },
      ),
      own(STYLES.source, 'Notes original text', { size: 20, color: MUTED }),
      own(STYLES.footer, 'Notes footer', { size: 17, color: SUBTLE }, { spacing: { after: 0 } }),
    ],
  };
}

const bulletLevels = ['•', '–', '·', '·'].map((text, level) => ({
  level,
  format: LevelFormat.BULLET,
  text,
  alignment: AlignmentType.LEFT,
  style: {
    run: { font: FONT, color: SUBTLE },
    paragraph: { indent: { left: 300 + level * 300, hanging: 220 } },
  },
}));

/** Title for the page footer: one line, cut at a safe length. */
function footerTitle(title: string): string {
  const chars = [...xmlSafe(title).replace(/\s+/g, ' ').trim()];
  return chars.length > 72 ? `${chars.slice(0, 71).join('').trimEnd()}…` : chars.join('');
}

/**
 * Renders `notes.docx`. Byte-reproducible (the notes.jpg polyglot must be deterministic, D68):
 * the `docx` package stamps "now" into docProps/core.xml and the ZIP entries, so the package
 * is re-written with our ZIP writer, `[Content_Types].xml` first, timestamps = `updatedAt`, and
 * the core created/modified dates taken from the data.
 */
export async function renderDocx(data: StudyData): Promise<Buffer> {
  const doc = new Document({
    creator: 'notes.jpg',
    lastModifiedBy: 'notes.jpg',
    title: xmlSafe(data.title),
    ...(data.subject ? { subject: xmlSafe(data.subject) } : {}),
    description: 'Study notes made with notes.jpg',
    styles: documentStyles(),
    numbering: { config: [{ reference: BULLETS, levels: bulletLevels }] },
    sections: [
      {
        properties: { page: { size: PAGE, margin: MARGIN } },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                style: STYLES.footer,
                tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_WIDTH }],
                children: [
                  new TextRun(footerTitle(data.title)),
                  new TextRun({
                    children: [new Tab(), PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES],
                  }),
                ],
              }),
            ],
          }),
        },
        children: buildChildren(data),
      },
    ],
  });
  return normalizeDocx(await Packer.toBuffer(doc), data);
}

function normalizeDocx(docx: Buffer, data: StudyData): Buffer {
  const { entries } = readZip(docx);
  const ordered = [
    ...entries.filter((e) => e.name === '[Content_Types].xml'),
    ...entries.filter((e) => e.name !== '[Content_Types].xml'),
  ].map((e) => {
    if (e.name !== 'docProps/core.xml') return { name: e.name, data: e.data };
    const xml = e.data
      .toString('utf8')
      .replace(
        /(<dcterms:created[^>]*>)[^<]*(<\/dcterms:created>)/,
        `$1${new Date(data.createdAt).toISOString()}$2`,
      )
      .replace(
        /(<dcterms:modified[^>]*>)[^<]*(<\/dcterms:modified>)/,
        `$1${new Date(data.updatedAt).toISOString()}$2`,
      );
    return { name: e.name, data: Buffer.from(xml, 'utf8') };
  });
  return writeZip(ordered, { date: new Date(data.updatedAt) });
}
