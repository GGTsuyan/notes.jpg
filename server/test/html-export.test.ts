import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { parseStudyData, type StudyData } from '@notes-jpg/shared';
import { createApp } from '../src/app.js';
import sharp from 'sharp';
import {
  POLYGLOT_HTML_PREFIX,
  buildCsp,
  documentLang,
  escapeHtml,
  loadTemplateAssets,
  renderPolyglotHtmlLayer,
  renderStudyHtml,
  renderStudyHtmlParts,
  serializeJsonForHtml,
} from '../src/exports/html.js';
import { closesComment, simulatePolyglot } from '../scripts/polyglot-sim.js';
import { attachmentHeader } from '../src/routes/export.js';
import { silentLogger, testConfig } from './helpers.js';

const SAMPLE = new URL('../../docs/samples/biology-notes.json', import.meta.url);

function sample(): StudyData {
  const parsed = parseStudyData(JSON.parse(readFileSync(SAMPLE, 'utf8')));
  if (!parsed.success) throw new Error('docs/samples/biology-notes.json is not valid StudyData');
  return parsed.data;
}

const XSS = '</script><script>window.__pwned=1</script>';

/** Hostile and international text in every kind of field. */
function hostile(): StudyData {
  const data = sample();
  return {
    ...data,
    title: `${XSS} <!-- & "quotes" 'single' {{APP}}`,
    subject: 'Kasaysayan ng Pilipinas — ñ, á, 漢字, 🧬🔬',
    topics: [
      {
        id: 't1',
        title: '<img src=x onerror="window.__pwned=2">',
        summary: 'Line\u2028separator and paragraph\u2029separator; <!-- comment --> & <b>bold</b>',
        keyPoints: ['Ang mitochondria ay may sariling DNA 🧬', '</SCRIPT >', '<![CDATA[x]]>'],
      },
    ],
    flashcards: [{ id: 'f1', front: XSS, back: '<svg onload="window.__pwned=3">' }],
  };
}

/** What Phase 7 import will do: find the JSON block by id and JSON.parse its text. */
function extractData(html: string): unknown {
  const match = /<script type="application\/json" id="notesjpg-data">([\s\S]*?)<\/script>/.exec(
    html,
  );
  if (!match) throw new Error('no data block');
  return JSON.parse(match[1]!);
}

function inlineSources(html: string) {
  const style = /<style id="notesjpg-style">([\s\S]*?)<\/style>/.exec(html)![1]!;
  const scripts = [...html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g)];
  const app = scripts.find((m) => !m[0].startsWith('<script type='))![1]!;
  return { style, app, scriptCount: scripts.length };
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('base64');

describe('renderStudyHtml', () => {
  it('writes the notes.jpg markers, title, lang and a strict CSP', () => {
    const html = renderStudyHtml(sample());
    expect(
      html.startsWith('<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">'),
    ).toBe(true);
    expect(html.endsWith('</body>\n</html>\n')).toBe(true);
    expect(html).toContain('<meta name="generator" content="notes.jpg">');
    expect(html).toContain('<meta name="notesjpg-schema" content="1">');
    expect(html).toContain('<div id="notesjpg-root">');
    expect(html).toContain('<title>Biology Notes — The Cell</title>');
    expect(html).toContain('<html lang="en">');
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain('img-src data:');
    expect(csp).toContain('; font-src data:;'); // only the embedded typeface (D106)
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    // No placeholders left behind.
    expect(html).not.toMatch(/\{\{[A-Z]+\}\}/);
  });

  it('round-trips the embedded JSON exactly', () => {
    const data = sample();
    const html = renderStudyHtml(data);
    expect(extractData(html)).toEqual(data);
    expect(parseStudyData(extractData(html)).success).toBe(true);
  });

  it('escapes hostile and international text so it cannot leave the data block', () => {
    const data = hostile();
    const html = renderStudyHtml(data);

    expect(extractData(html)).toEqual(data);
    // Exactly our three script elements (data + math + app) and one style element exist.
    const { scriptCount } = inlineSources(html);
    expect(scriptCount).toBe(3);
    expect(html.match(/<script/gi)).toHaveLength(3);
    expect(html.match(/<\/script/gi)).toHaveLength(3);
    expect(html.match(/<style/gi)).toHaveLength(1);
    expect(html).not.toContain('window.__pwned=1</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<!-- comment');
    expect(html).not.toContain('<!-- &');
    expect(html).not.toContain('\u2028');
    expect(html).not.toContain('\u2029');

    const block = /id="notesjpg-data">([\s\S]*?)<\/script>/.exec(html)![1]!;
    expect(block).not.toMatch(/[<>&\u2028\u2029]/);
    expect(block).toContain('\\u003c/script\\u003e');
    expect(block).toContain('\\u2028');
    expect(block).toContain('🧬'); // non-ASCII stays readable UTF-8
    expect(block).toContain('{{APP}}'); // placeholders inside data are not expanded

    // Title element and text are escaped.
    expect(html).toContain(
      '<title>&lt;/script&gt;&lt;script&gt;window.__pwned=1&lt;/script&gt; &lt;!-- &amp; &quot;quotes&quot; &#39;single&#39; {{APP}}</title>',
    );
    // The app script appears exactly once (the {{APP}} in the title was not expanded).
    const { app } = inlineSources(html);
    expect(html.split(app).length).toBe(2);
  });

  it('allows exactly the inline script and style through CSP hashes', () => {
    const html = renderStudyHtml(sample());
    const { style, app } = inlineSources(html);
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!;
    expect(csp).toContain(`script-src 'sha256-${sha256(app)}'`);
    expect(csp).toContain(`style-src 'sha256-${sha256(style)}'`);
    expect(csp).toBe(buildCsp(`'sha256-${sha256(app)}'`, `'sha256-${sha256(style)}'`));
    // Hashes cover the template sources byte for byte.
    const assets = loadTemplateAssets();
    expect(app).toBe(assets.js);
    expect(style).toBe(assets.css);
  });

  it('references no network resources at all', () => {
    const full = renderStudyHtml(sample());
    expect(full).not.toMatch(/https?:\/\//i);
    // Outside the inert data block (which may hold any text the student wrote, escaped):
    const html = full.replace(/id="notesjpg-data">[\s\S]*?<\/script>/, '');
    expect(html).not.toMatch(/\/\/[a-z0-9.-]+\.[a-z]{2,}/i); // protocol-relative URLs
    expect(html).not.toMatch(/\s(src|href|action|poster|srcset)=/i);
    expect(html).not.toMatch(/@import/i);
    // The only url()s are the two embedded woff2 files.
    const urls = [...html.matchAll(/url\(([^)]{0,30})/g)].map((m) => m[1]);
    expect(urls).toHaveLength(2);
    for (const url of urls) expect(url).toMatch(/^data:font\/woff2;base64,d09GMg/); // "wOF2"
    expect(html).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/);
  });

  it('builds the page with DOM APIs only (no innerHTML or eval in the template)', () => {
    const { js, html } = loadTemplateAssets();
    for (const forbidden of [
      'innerHTML',
      'outerHTML',
      'insertAdjacentHTML',
      'document.write',
      'eval(',
      'new Function',
      "setTimeout('",
    ]) {
      expect(js).not.toContain(forbidden);
    }
    expect(js).toContain('textContent');
    expect(js).toContain("JSON.parse(source ? source.textContent : '')");
    // Template placeholders are exactly the ones the renderer fills in.
    expect([...html.matchAll(/\{\{([A-Z]+)\}\}/g)].map((m) => m[1]).sort()).toEqual([
      'APP',
      'CSPMETA',
      'DATA',
      'MATH',
      'SCHEMA',
      'STYLES',
      'TITLE',
    ]);
  });

  it('keeps a large document reasonably small and fast', () => {
    const data = sample();
    const big: StudyData = {
      ...data,
      flashcards: Array.from({ length: 300 }, (_, i) => ({
        id: `f${i}`,
        front: `Question ${i}: ${'lorem ipsum '.repeat(20)}`,
        back: `Answer ${i}: ${'dolor sit amet '.repeat(20)}`,
      })),
      quiz: Array.from({ length: 200 }, (_, i) => ({
        id: `q${i}`,
        question: `Question ${i}?`,
        choices: ['A', 'B', 'C', 'D'],
        answerIndex: i % 4,
        explanation: 'Because.',
      })),
    };
    expect(parseStudyData(big).success).toBe(true);
    const started = performance.now();
    const html = renderStudyHtml(big);
    expect(performance.now() - started).toBeLessThan(500);
    expect(Buffer.byteLength(html)).toBeLessThan(1_000_000);
    expect(extractData(html)).toEqual(big);
  });
});

describe('polyglot HTML layer (Phase 7 contract)', () => {
  it('splits into a fixed COM prefix and a layer that closes and reopens a comment', () => {
    const layer = renderPolyglotHtmlLayer(sample());
    expect(layer.comPrefix).toBe(POLYGLOT_HTML_PREFIX);
    expect(layer.comPrefix).toBe('<!DOCTYPE html><html><head><meta charset="utf-8">');
    expect(layer.afterImage.startsWith('-->\n<meta name="viewport"')).toBe(true);
    expect(layer.afterImage.endsWith('</body>\n</html>\n<!--')).toBe(true);
  });

  it('never closes or opens a comment anywhere else, even with hostile text', () => {
    for (const data of [sample(), hostile()]) {
      const { afterImage } = renderPolyglotHtmlLayer(data);
      const inner = afterImage.slice(3, -4);
      expect(inner).not.toContain('-->');
      expect(inner).not.toContain('--!>');
      expect(inner).not.toContain('<!--');
      expect(extractData(afterImage)).toEqual(data);
    }
  });

  it('carries the same CSP as a notesjpg-csp meta (installed into <head> by the app)', () => {
    const data = sample();
    const standalone = renderStudyHtmlParts(data, 'standalone');
    const poly = renderStudyHtmlParts(data, 'polyglot');
    expect(poly.csp).toBe(standalone.csp);
    expect(poly.bodyHtml).toBe(standalone.bodyHtml);
    expect(poly.headHtml).toContain(`<meta name="notesjpg-csp" content="${poly.csp}">`);
    expect(poly.headHtml).not.toContain('http-equiv');
    expect(standalone.headHtml).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${poly.csp}">`,
    );
    // Same inline sources → the hashes in the policy hold in both layouts.
    const layer = renderPolyglotHtmlLayer(data);
    const { style, app } = inlineSources(layer.afterImage);
    expect(poly.csp).toContain(`'sha256-${sha256(app)}'`);
    expect(poly.csp).toContain(`'sha256-${sha256(style)}'`);
    const { js } = loadTemplateAssets();
    expect(js).toContain('doc.querySelector(\'meta[name="notesjpg-csp"]\')');
  });

  it('standalone = DOCTYPE + <html lang> + head + body', () => {
    const data = { ...sample(), language: ['fil', 'en'] };
    const parts = renderStudyHtmlParts(data);
    expect(renderStudyHtml(data)).toBe(
      `<!DOCTYPE html>\n<html lang="fil">\n<head>\n<meta charset="utf-8">${parts.headHtml}${parts.bodyHtml}</html>\n`,
    );
  });

  it('the test simulator builds a real JPEG with the HTML layer after EOI', async () => {
    const file = await simulatePolyglot(sample());
    expect([...file.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xfe]);
    const meta = await sharp(file).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(240);
    const firstClose = file.indexOf('-->');
    expect(file.subarray(0, firstClose).includes('<!--')).toBe(true);
    expect(closesComment(file.subarray(0, firstClose))).toBe(false);
    expect(file.subarray(firstClose, firstClose + 20).toString()).toBe('-->\n<meta name="view');
  });
});

describe('html helpers', () => {
  it('escapeHtml escapes the five special characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });

  it('serializeJsonForHtml escapes <, >, &, U+2028 and U+2029 and stays parseable', () => {
    const value = { s: '</script><!--&\u2028\u2029 ñ 🧬' };
    const out = serializeJsonForHtml(value);
    expect(out).toBe('{"s":"\\u003c/script\\u003e\\u003c!--\\u0026\\u2028\\u2029 ñ 🧬"}');
    expect(JSON.parse(out)).toEqual(value);
  });

  it('documentLang accepts language tags and falls back to en', () => {
    expect(documentLang({ language: ['fil', 'en'] })).toBe('fil');
    expect(documentLang({ language: ['en-PH'] })).toBe('en-PH');
    expect(documentLang({ language: ['"><script>'] })).toBe('en');
    expect(documentLang({ language: [] })).toBe('en');
  });

  it('attachmentHeader adds an RFC 5987 filename* for non-ASCII names', () => {
    expect(attachmentHeader('biology-notes.html')).toBe(
      `attachment; filename="biology-notes.html"; filename*=UTF-8''biology-notes.html`,
    );
    expect(attachmentHeader('tala ñ "x".html')).toBe(
      `attachment; filename="tala _ _x_.html"; filename*=UTF-8''tala%20%C3%B1%20%22x%22.html`,
    );
  });
});

describe('POST /api/export/html', () => {
  const app = () => createApp({ config: testConfig(), logger: silentLogger, aiProvider: null });

  it('returns the HTML file as a download named after the title', async () => {
    const data = sample();
    const res = await request(app()).post('/api/export/html').send(data);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="biology-notes-the-cell.html"; filename*=UTF-8''biology-notes-the-cell.html`,
    );
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.text).toBe(renderStudyHtml(data));
    expect(extractData(res.text)).toEqual(data);
  });

  it('falls back to notes.html when the title has no ASCII letters', async () => {
    const res = await request(app())
      .post('/api/export/html')
      .send({ ...sample(), title: '生物学 🧬' });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('filename="notes.html"');
    expect(res.text).toContain('<title>生物学 🧬</title>');
  });

  it('rejects invalid StudyData with 400 VALIDATION_ERROR', async () => {
    const bad = { ...sample(), title: '   ', quiz: [{ id: 'q', question: 'Q', choices: ['a'] }] };
    const res = await request(app()).post('/api/export/html').send(bad);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.headers['content-type']).toMatch(/application\/json/);

    const draftLike = await request(app())
      .post('/api/export/html')
      .send({ ...sample(), flashcards: [{ id: 'f1', front: '', back: 'x' }] });
    expect(draftLike.status).toBe(400);

    const noBody = await request(app()).post('/api/export/html');
    expect(noBody.status).toBe(400);
  });

  it('rejects malformed JSON (400) and bodies over the limit (413)', async () => {
    const malformed = await request(app())
      .post('/api/export/html')
      .set('Content-Type', 'application/json')
      .send('{"title":');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('BAD_REQUEST');

    const huge = await request(app())
      .post('/api/export/html')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ ...sample(), padding: 'x'.repeat(6 * 1024 * 1024) }));
    expect(huge.status).toBe(413);
    expect(huge.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
