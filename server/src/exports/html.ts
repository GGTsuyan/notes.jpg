import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { EXPORT_SCHEMA_VERSION, type StudyData } from '@notes-jpg/shared';
import { buildMathIndex } from './math.js';

/**
 * Offline HTML study guide (D11, D43–D48, D51–D54).
 *
 * The page is a trusted template (`html-template/`: template.html, styles.css, app.js) with a
 * few values filled in at render time: the escaped title, the study data as an inert JSON
 * block and a Content-Security-Policy whose script/style hashes are computed from the exact
 * inline sources. Nothing in the output references the network: the typeface is embedded as
 * `data:` (D106).
 *
 * Two layouts share the same head/body markup:
 * - standalone `.html`: `<!DOCTYPE html><html lang><head><meta charset>` + head + body + `</html>`
 *   with the CSP as a real `<meta http-equiv>` in <head>;
 * - polyglot layer (Phase 7 `.jpg`): the fixed prefix {@link POLYGLOT_HTML_PREFIX} lives in the
 *   JPEG COM segment, then `-->` + head + body + `</html>` + `<!--` follow the image. The 6 JPEG
 *   bytes before the doctype put the browser in quirks mode and make the parser start <body>
 *   early, so a CSP meta in the markup would be ignored ("outside <head>"). In that layout the
 *   policy is written as `<meta name="notesjpg-csp">` and the app installs it into <head> as
 *   its first action (before any later bytes are parsed), then removes every stray node.
 */

export interface TemplateAssets {
  /** Markup from after `<meta charset>` to `</body>` with `{{PLACEHOLDERS}}`. */
  html: string;
  css: string;
  js: string;
}

/**
 * Exactly what the polyglot's JPEG COM segment starts with (Phase 7 appends `<!--` and the
 * PDF header to it). No `lang` attribute: the app sets `<html lang>` at runtime.
 */
export const POLYGLOT_HTML_PREFIX = '<!DOCTYPE html><html><head><meta charset="utf-8">';

/** DOM id of the app root; everything outside it (except our own head elements) is removed. */
export const HTML_ROOT_ID = 'notesjpg-root';
/** DOM id of the inert JSON data block (D11). Import (Phase 8) looks for this. */
export const HTML_DATA_ID = 'notesjpg-data';
/**
 * DOM id of the inert JSON block with the pre-rendered math (D94): MathML as allowlisted data,
 * keyed by the string it belongs to. Not part of the study data; import ignores it.
 */
export const HTML_MATH_ID = 'notesjpg-math';

const TEMPLATE_DIR = new URL('./html-template/', import.meta.url);

const FONT_PACKAGE = '@fontsource-variable/schibsted-grotesk';

/**
 * The app's typeface as `@font-face` rules with the (Latin and Latin Extended, upright) woff2
 * files inlined as base64 `data:` URLs, about 90 KB. Other scripts use the reader's own fonts.
 */
function embeddedFonts(): string {
  const require = createRequire(import.meta.url);
  const css = readFileSync(require.resolve(`${FONT_PACKAGE}/index.css`), 'utf8');
  const rules = css.match(/@font-face \{[^}]*\}/g) ?? [];
  const embedded = rules.map((rule) =>
    rule
      .replace(/url\(\.\/files\/([\w-]+\.woff2)\)/, (_match, file: string) => {
        const font = readFileSync(require.resolve(`${FONT_PACKAGE}/files/${file}`));
        return `url(data:font/woff2;base64,${font.toString('base64')})`;
      })
      .replace(/\s+/g, ' '),
  );
  if (embedded.length === 0 || embedded.some((r) => !r.includes('url(data:') || r.includes('./')))
    throw new Error(`${FONT_PACKAGE}: unexpected index.css`);
  return embedded.join('\n');
}

let cachedAssets: TemplateAssets | null = null;

/**
 * Reads the template files once. They live next to this module in `src/` and are copied
 * to `dist/exports/html-template/` by the server build (`scripts/copy-assets.js`).
 */
export function loadTemplateAssets(): TemplateAssets {
  if (cachedAssets) return cachedAssets;
  const read = (name: string) =>
    readFileSync(new URL(name, TEMPLATE_DIR), 'utf8').replace(/\r\n/g, '\n');
  const assets = {
    html: read('template.html').trim(),
    css: read('styles.css').trim().replace('/*{{FONTS}}*/', embeddedFonts),
    js: read('app.js').trim(),
  };
  // The inline sources must not be able to end their own element or a comment early.
  if (/<\/style|<!--|-->/i.test(assets.css)) {
    throw new Error('styles.css must not contain "</style", "<!--" or "-->"');
  }
  if (/<\/script|<script|<!--|-->/i.test(assets.js)) {
    throw new Error('app.js must not contain "</script", "<script", "<!--" or "-->"');
  }
  cachedAssets = assets;
  return assets;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes text for HTML element content and quoted attribute values. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]!);
}

/**
 * JSON for a `<script type="application/json">` block: `<`, `>`, `&`, U+2028 and U+2029 are
 * written as `\uXXXX` escapes, so the text can never close the element, open or close a
 * comment or break a line in old JS parsers. `JSON.parse(el.textContent)` returns the
 * original value.
 */
export function serializeJsonForHtml(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** CSP source expression for an inline element's exact text content. */
export function cspHash(source: string): string {
  return `'sha256-${createHash('sha256').update(source, 'utf8').digest('base64')}'`;
}

/**
 * Strict policy: only the inline script and style we wrote may run/apply; no network at all
 * (`font-src data:` is the embedded typeface).
 */
export function buildCsp(scriptHash: string, styleHash: string): string {
  return [
    "default-src 'none'",
    `script-src ${scriptHash}`,
    `style-src ${styleHash}`,
    'img-src data:',
    'font-src data:',
    "connect-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** `<html lang>`: the first language hint if it looks like a BCP-47 tag, else "en". */
export function documentLang(data: Pick<StudyData, 'language'>): string {
  const first = data.language[0]?.trim() ?? '';
  return /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(first) ? first : 'en';
}

export type HtmlLayout = 'standalone' | 'polyglot';

export interface StudyHtmlParts {
  /** Value for `<html lang>` (already safe: `[A-Za-z0-9-]`). */
  lang: string;
  /** The Content-Security-Policy text (hash-based). */
  csp: string;
  /** From after `<meta charset="utf-8">` up to and including `</head>`. */
  headHtml: string;
  /** `<body>` … `</body>` (root, data block, app script). */
  bodyHtml: string;
}

/**
 * The pieces of the study guide. `layout` only changes how the CSP is carried (see module
 * comment); the style and script elements — and so their hashes — are identical.
 */
export function renderStudyHtmlParts(
  data: StudyData,
  layout: HtmlLayout = 'standalone',
): StudyHtmlParts {
  const { html, css, js } = loadTemplateAssets();
  const csp = buildCsp(cspHash(js), cspHash(css));
  const values: Record<string, string> = {
    // The policy only contains [A-Za-z0-9+/=' ;:-]: safe inside a double-quoted attribute.
    CSPMETA:
      layout === 'standalone'
        ? `<meta http-equiv="Content-Security-Policy" content="${csp}">`
        : `<meta name="notesjpg-csp" content="${csp}">`,
    SCHEMA: String(EXPORT_SCHEMA_VERSION),
    TITLE: escapeHtml(data.title),
    STYLES: css,
    DATA: serializeJsonForHtml(data),
    MATH: serializeJsonForHtml(buildMathIndex(data)),
    APP: js,
  };
  // Single pass: inserted values are never scanned for placeholders again.
  const filled = html.replace(
    /\{\{([A-Z]+)\}\}/g,
    (match: string, key: string) => values[key] ?? match,
  );
  const split = filled.indexOf('</head>') + '</head>'.length;
  return {
    lang: documentLang(data),
    csp,
    headHtml: `\n${filled.slice(0, split)}\n`,
    bodyHtml: `${filled.slice(split).trim()}\n`,
  };
}

/**
 * The standalone, self-contained `.html` study guide for already-validated StudyData
 * (callers validate with `StudyDataSchema`). Pure apart from reading the template once.
 */
export function renderStudyHtml(data: StudyData): string {
  const parts = renderStudyHtmlParts(data, 'standalone');
  return `<!DOCTYPE html>\n<html lang="${parts.lang}">\n<head>\n<meta charset="utf-8">${parts.headHtml}${parts.bodyHtml}</html>\n`;
}

export interface PolyglotHtmlLayer {
  /** Text that starts the JPEG COM segment ({@link POLYGLOT_HTML_PREFIX}). */
  comPrefix: string;
  /**
   * Bytes to write right after the JPEG's EOI: closes the comment opened in the COM segment
   * (`-->`), carries the whole app and ends by opening a comment (`<!--`) that hides the PDF
   * and ZIP data that follow. The assembler must guarantee that neither the JPEG scan data
   * nor the trailing PDF/ZIP bytes contain `-->` or `--!>` (D47).
   */
  afterImage: string;
}

/** The HTML layer of the notes.jpg polyglot (Phase 7 assembles the bytes). */
export function renderPolyglotHtmlLayer(data: StudyData): PolyglotHtmlLayer {
  const parts = renderStudyHtmlParts(data, 'polyglot');
  return {
    comPrefix: POLYGLOT_HTML_PREFIX,
    afterImage: `-->${parts.headHtml}${parts.bodyHtml}</html>\n<!--`,
  };
}
