import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ParagraphChild,
} from 'docx';
import { mayContainMath, splitMath, type MindMapNode, type StudyData } from '@notes-jpg/shared';
import { latexToWordMath } from './omml.js';
import { readZip } from './zip-read.js';
import { writeZip } from './zip.js';

/**
 * Editable Word document (Phase 6) built with the `docx` package: genuine OOXML, no templates.
 * Text goes through {@link xmlSafe} so characters XML 1.0 forbids (C0 controls, lone surrogates,
 * U+FFFE/U+FFFF) can never make the document unreadable; everything else (Filipino, CJK, emoji)
 * is kept as-is — Word substitutes fonts itself. Math written as `$…$` / `$$…$$` becomes native,
 * editable Word equations (D94, `omml.ts`); display equations get their own centred paragraph.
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
const MUTED = '555555';
const FONT = 'Calibri';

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
 * Paragraphs for a text that may hold display equations: prose stays in paragraphs like
 * {@link para}, each display equation line becomes its own centred paragraph.
 */
function paras(text: string, opts: Parameters<typeof para>[1] = {}): Paragraph[] {
  if (!mayContainMath(text) || !splitMath(text).some((s) => s.kind === 'math' && s.display))
    return [para(text, opts)];
  const out: Paragraph[] = [];
  let prose = '';
  const flush = () => {
    const t = prose.replace(/^\s*\n|\n\s*$/g, '');
    if (t.trim()) out.push(para(t, { ...opts, after: 60 }));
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

function para(
  text: string,
  opts: {
    bold?: boolean;
    italics?: boolean;
    color?: string;
    size?: number;
    indent?: number;
    after?: number;
  } = {},
) {
  const { indent, after = 120, ...run } = opts;
  return new Paragraph({
    children: rich(text, run),
    spacing: { after },
    ...(indent ? { indent: { left: indent } } : {}),
  });
}

function heading(
  text: string,
  level: (typeof HeadingLevel)[keyof typeof HeadingLevel],
  pageBreakBefore = false,
) {
  return new Paragraph({
    children: rich(text),
    heading: level,
    pageBreakBefore,
    spacing: { before: 240, after: 120 },
  });
}

function bullet(text: string | ParagraphChild[], level = 0) {
  return new Paragraph({
    children: typeof text === 'string' ? rich(text) : text,
    bullet: { level },
    spacing: { after: 60 },
  });
}

const thin = { style: BorderStyle.SINGLE, size: 4, color: 'D9D8D3' };
const borders = {
  top: thin,
  bottom: thin,
  left: thin,
  right: thin,
  insideHorizontal: thin,
  insideVertical: thin,
};

function cell(text: string, opts: { bold?: boolean; width: number; shade?: boolean }) {
  return new TableCell({
    width: { size: opts.width, type: WidthType.PERCENTAGE },
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    ...(opts.shade ? { shading: { fill: 'F2F1ED', type: 'clear', color: 'auto' } } : {}),
    children: [new Paragraph({ children: rich(text, { bold: opts.bold }) })],
  });
}

function table(header: string[], rows: string[][], widths: number[]): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders,
    rows: [
      new TableRow({
        tableHeader: true,
        children: header.map((h, i) => cell(h, { bold: true, width: widths[i]!, shade: true })),
      }),
      ...rows.map(
        (r) =>
          new TableRow({
            cantSplit: true,
            children: r.map((t, i) => cell(t, { width: widths[i]! })),
          }),
      ),
    ],
  });
}

function outline(root: MindMapNode): Paragraph[] {
  const out: Paragraph[] = [para(root.label, { bold: true })];
  const stack: Array<{ node: MindMapNode; depth: number }> = root.children
    .map((node) => ({ node, depth: 0 }))
    .reverse();
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    out.push(bullet(node.label, Math.min(depth, 8)));
    for (let i = node.children.length - 1; i >= 0; i--)
      stack.push({ node: node.children[i]!, depth: depth + 1 });
  }
  return out;
}

/** Builds the document body (exported for tests / reuse). */
function buildChildren(data: StudyData): Array<Paragraph | Table> {
  const c: Array<Paragraph | Table> = [];
  c.push(new Paragraph({ children: runs(data.title), heading: HeadingLevel.TITLE }));
  if (data.subject?.trim()) c.push(para(data.subject, { color: MUTED, size: 26 }));
  c.push(
    para(
      `${data.topics.length} topics · ${data.definitions.length} definitions · ${data.flashcards.length} flashcards · ${data.quiz.length} questions`,
      { color: MUTED, size: 18, after: 240 },
    ),
  );

  const unsure = data.pages.filter((p) => p.confidence !== 'high' || p.unclearSegments.length > 0);
  if (data.warnings.length || unsure.length) {
    c.push(heading('Check against your notes', HeadingLevel.HEADING_2));
    const pageNo = new Map(data.pages.map((p, i) => [p.id, i + 1]));
    for (const w of data.warnings) {
      const n = w.pageId ? pageNo.get(w.pageId) : undefined;
      c.push(bullet(runs(n ? `Page ${n}: ${w.message}` : w.message, { italics: true })));
    }
    for (const p of unsure) {
      c.push(
        bullet(
          runs(
            `Page ${data.pages.indexOf(p) + 1} (${p.sourceName}) was read with ${p.confidence} confidence.`,
            {
              italics: true,
            },
          ),
        ),
      );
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
      c.push(para(`${i + 1}. ${q.question}`, { bold: true, after: 60 }));
      q.choices.forEach((choice, j) =>
        c.push(para(`${LETTERS[j]}. ${choice}`, { indent: 360, after: 40 })),
      );
      c.push(para('', { after: 80 }));
    });
    c.push(heading('Answer key', HeadingLevel.HEADING_1, true));
    data.quiz.forEach((q, i) => {
      c.push(
        para(`${i + 1}. ${LETTERS[q.answerIndex]} — ${q.choices[q.answerIndex] ?? ''}`, {
          bold: true,
          after: 40,
        }),
      );
      if (q.explanation.trim()) c.push(...paras(q.explanation, { indent: 360, color: MUTED }));
    });
  }

  const pages = data.pages.filter((p) => p.extractedText.trim());
  if (pages.length) {
    c.push(heading('Original text', HeadingLevel.HEADING_1, true));
    data.pages.forEach((p, i) => {
      if (!p.extractedText.trim()) return;
      c.push(heading(`Page ${i + 1} · ${p.sourceName}`, HeadingLevel.HEADING_3));
      for (const seg of p.unclearSegments)
        c.push(para(`Unclear: ${seg}`, { italics: true, color: MUTED }));
      c.push(...paras(p.extractedText, { size: 20 }));
    });
  }
  return c;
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
    styles: {
      default: { document: { run: { font: FONT, size: 22 } } },
    },
    sections: [
      {
        properties: {
          page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    children: [PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES],
                    color: '8A8A86',
                    size: 16,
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
