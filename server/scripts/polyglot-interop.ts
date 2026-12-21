/**
 * `npm run test:polyglot` — opens ONE generated notes.jpg with REAL readers on this machine,
 * renamed to each extension (no conversion), and prints a compatibility matrix.
 *
 *   JPEG  sharp · Windows GDI+ (System.Drawing) · Chromium <img>
 *   HTML  Chromium file:// offline (all tabs, persistence, no requests/errors/CSP violations)
 *         · Microsoft Edge (channel msedge) · Google Chrome (channel chrome)
 *   PDF   pdf.js · pdf-lib · Edge PDF viewer (headed) · Chrome PDF viewer (headed)
 *   ZIP   own reader · Python zipfile · .NET ZipFile · tar.exe · Explorer Shell (list + CopyHere)
 *         · 7-Zip (if installed) · Info-ZIP unzip (non-Windows, if installed)
 *
 * Checks that need something that isn't installed are SKIPPED with a reason; any FAIL exits 1.
 * Screenshots go to e2e/screenshots/polyglot-*.png. Temp files live under os.tmpdir() (short
 * paths: this checkout is deep and Windows tools hit MAX_PATH).
 *
 * Usage: tsx --conditions=source scripts/polyglot-interop.ts [--no-headed]
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import sharp from 'sharp';
import { parseStudyData, type StudyData } from '@notes-jpg/shared';
import { buildPackageEntries, type OriginalFile } from '../src/exports/package.js';
import { renderPdf } from '../src/exports/pdf.js';
import {
  buildNotesJpg,
  extractEmbeddedStudyData,
  verifyNotesJpg,
} from '../src/exports/polyglot.js';
import { readZip } from '../src/exports/zip-read.js';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const SCREENSHOTS = here('../../e2e/screenshots/');
const SAMPLE_JSON = here('../../docs/samples/biology-notes.json');
const SAMPLE_JPG = here('../../docs/samples/biology-notes.jpg');
GlobalWorkerOptions.workerSrc = pathToFileURL(
  here('../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'),
).href;

const headed = !process.argv.includes('--no-headed');
const FILIPINO = 'Ang Niño ay nasa Parañaque';

type Status = 'PASS' | 'FAIL' | 'SKIP';
const results: { layer: string; reader: string; status: Status; detail: string }[] = [];

async function check(layer: string, reader: string, fn: () => Promise<string | void>) {
  const t = Date.now();
  try {
    const detail = (await fn()) ?? '';
    const skipped = detail.startsWith('SKIP:');
    results.push({
      layer,
      reader,
      status: skipped ? 'SKIP' : 'PASS',
      detail: skipped ? detail.slice(5).trim() : `${detail} (${Date.now() - t} ms)`.trim(),
    });
  } catch (err) {
    results.push({ layer, reader, status: 'FAIL', detail: (err as Error).message.split('\n')[0]! });
  }
  const r = results.at(-1)!;
  console.log(`${r.status.padEnd(4)}  ${layer.padEnd(4)}  ${reader.padEnd(34)} ${r.detail}`);
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

function run(cmd: string, args: string[], timeout = 120_000) {
  return spawnSync(cmd, args, { encoding: 'utf8', timeout, windowsHide: true });
}

function powershell(script: string, sta = false) {
  const r = run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    ...(sta ? ['-STA'] : []),
    '-Command',
    `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`,
  ]);
  if (r.status !== 0) throw new Error(`powershell: ${(r.stderr || r.stdout || '').trim()}`);
  return r.stdout.trim();
}

function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory()
      ? listFiles(full, `${prefix}${name}/`)
      : [`${prefix}${name}`];
  });
}

async function pdfJsText(buf: Buffer) {
  const task = getDocument({ data: new Uint8Array(buf) });
  const doc = await task.promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    for (const item of content.items) if ('str' in item) text += `${item.str} `;
  }
  const pages = doc.numPages;
  await task.destroy();
  return { pages, text: text.replace(/\s+/g, ' ') };
}

// -------------------------------------------------------------------------------------------
// The file under test

const parsed = parseStudyData(JSON.parse(readFileSync(SAMPLE_JSON, 'utf8')));
if (!parsed.success) throw new Error('docs/samples/biology-notes.json is not valid StudyData');
const sample = parsed.data;
const data: StudyData = {
  ...sample,
  definitions: [
    ...sample.definitions,
    { id: 'dfil', term: 'Señorita', definition: `${FILIPINO}; ñ Ñ á é í ó ú.` },
  ],
};
const png = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#fffef6' } })
  .png()
  .toBuffer();
const photo = await sharp({
  create: {
    width: 300,
    height: 400,
    channels: 3,
    background: '#1d2a6b',
    noise: { type: 'gaussian', mean: 120, sigma: 50 },
  },
})
  .jpeg({ quality: 80 })
  .toBuffer();
const originals: OriginalFile[] = [
  { kind: 'jpeg', data: photo },
  { kind: 'png', data: png },
];

const work = mkdtempSync(path.join(tmpdir(), 'njpg-io-'));
const file = await buildNotesJpg(data, originals);
// reviewer.pdf inside notes.jpg is the PDF layer's own render (hex document info; D78).
const expectedEntries = await buildPackageEntries(data, originals, {
  pdf: await renderPdf(data, { hexInfo: true }),
});
const as = (ext: string) => {
  const p = path.join(work, `biology-notes.${ext}`);
  writeFileSync(p, file);
  return p;
};
const jpgPath = as('jpg');
const htmlPath = as('html');
const pdfPath = as('pdf');
const zipPath = as('zip');
mkdirSync(SCREENSHOTS, { recursive: true });
console.log(`notes.jpg: ${file.length} bytes → ${work}\n`);

await check('ALL', 'verifyNotesJpg (4 layers + invariants)', async () => {
  const report = await verifyNotesJpg(file);
  return `${report.zip.entries.length} entries, ${report.pdf.objects} PDF objects`;
});
await check('ALL', 'docs/samples/biology-notes.jpg', async () => {
  const fresh = await buildNotesJpg(sample);
  assert(existsSync(SAMPLE_JPG), 'missing — run npm run sample:files -w server');
  assert(readFileSync(SAMPLE_JPG).equals(fresh), 'differs from a fresh build (not deterministic?)');
  await verifyNotesJpg(fresh);
  return 'byte-identical to a fresh build, verified';
});

// -------------------------------------------------------------------------------------------
// JPEG

await check('JPEG', 'sharp (libvips/libjpeg-turbo) decode', async () => {
  const meta = await sharp(jpgPath).metadata();
  const raw = await sharp(jpgPath).raw().toBuffer({ resolveWithObject: true });
  assert(meta.format === 'jpeg' && raw.info.width === 1200 && raw.info.height === 1500, 'size');
  await sharp(jpgPath).resize(600).png().toFile(path.join(SCREENSHOTS, 'polyglot-cover.png'));
  return '1200×1500 decoded';
});
await check('JPEG', 'Windows GDI+ (System.Drawing)', async () => {
  if (process.platform !== 'win32') return 'SKIP: not Windows';
  const out = powershell(
    `Add-Type -AssemblyName System.Drawing; $i=[System.Drawing.Image]::FromFile('${jpgPath}'); $b=New-Object System.Drawing.Bitmap $i; $c=$b.GetPixel(600,1490); "$($i.Width)x$($i.Height) $($i.RawFormat.Guid) $($c.R),$($c.G),$($c.B)"; $b.Dispose(); $i.Dispose()`,
  );
  assert(out.startsWith('1200x1500 b96b3cae-0728-11d3-9d7b-0000f81ef32e'), `got ${out}`);
  return out.replace(/ b96b\S+/, ' (ImageFormat.Jpeg)');
});

// -------------------------------------------------------------------------------------------
// Browsers

async function launch(channel?: 'msedge' | 'chrome', isHeaded = false): Promise<Browser | null> {
  try {
    return await chromium.launch({ channel, headless: !isHeaded });
  } catch {
    return null;
  }
}

interface GuideRun {
  requests: string[];
  errors: string[];
  violations: () => Promise<string[]>;
}

async function openOffline(browser: Browser, url: string, viewport = { width: 1280, height: 860 }) {
  const context = await browser.newContext({ viewport, offline: true });
  const requests: string[] = [];
  context.on('request', (r) => requests.push(r.url()));
  await context.route('**/*', (route) =>
    route.request().url() === url ? route.continue() : route.abort(),
  );
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const w = window as unknown as { __v: string[] };
    w.__v = [];
    document.addEventListener('securitypolicyviolation', (e) => w.__v.push(e.violatedDirective));
  });
  await page.goto(url);
  await page.locator('#notesjpg-root[data-ready="true"]').waitFor({ state: 'attached' });
  const run: GuideRun = {
    requests,
    errors,
    violations: () => page.evaluate(() => (window as unknown as { __v: string[] }).__v),
  };
  return { context, page, run };
}

async function exerciseGuide(page: Page, run: GuideRun, url: string, shot: string) {
  assert((await page.evaluate(() => document.compatMode)) === 'BackCompat', 'expected quirks');
  const h1 = await page.getByRole('heading', { level: 1 }).textContent();
  assert(h1 === data.title, `title ${h1}`);
  const body = await page.evaluate(() => document.body.innerText);
  assert(!body.includes('%PDF') && !body.includes('\uFFFD'), 'garbage');
  const stray = await page.evaluate(
    () =>
      Array.from(document.body.children).filter(
        (el) =>
          !/^(notesjpg-root|notesjpg-style|notesjpg-data|notesjpg-math|notesjpg-app)$/.test(
            el.id,
          ) && !/^(META|TITLE)$/.test(el.tagName),
      ).length,
  );
  assert(stray === 0, `${stray} stray elements`);
  await page.screenshot({ path: path.join(SCREENSHOTS, `${shot}-summary.png`) });
  // Flashcards
  await page.getByRole('tab', { name: /Flashcards/ }).click();
  await page.locator('button.card').click();
  const label = await page.locator('button.card').getAttribute('aria-label');
  assert(label === `Answer: ${data.flashcards[0]!.back}`, `card ${label}`);
  await page.getByRole('button', { name: /Known/ }).first().click();
  // Quiz: answer correctly
  await page.getByRole('tab', { name: /Quiz/ }).click();
  await page.locator(`button.choice[data-choice="${data.quiz[0]!.answerIndex}"]`).click();
  const verdict = await page.locator('.verdict').textContent();
  assert(verdict === 'Correct.', `verdict ${verdict}`);
  await page.screenshot({ path: path.join(SCREENSHOTS, `${shot}-quiz.png`) });
  // Mind map
  await page.getByRole('tab', { name: /Mind map/ }).click();
  const nodes = await page.locator('.mm-canvas g.mm-node').count();
  assert(nodes > 1, 'mind map empty');
  await page.screenshot({ path: path.join(SCREENSHOTS, `${shot}-mindmap.png`) });
  // Persistence: reload restores the tab
  await page.reload();
  await page.locator('#notesjpg-root[data-ready="true"]').waitFor({ state: 'attached' });
  const selected = await page.getByRole('tab', { name: /Mind map/ }).getAttribute('aria-selected');
  assert(selected === 'true', 'tab not restored after reload');
  assert(
    run.requests.every((u) => u === url),
    `requests: ${run.requests.join(', ')}`,
  );
  assert(run.errors.length === 0, `console errors: ${run.errors.join(' | ')}`);
  const v = await run.violations();
  assert(v.length === 0, `CSP violations: ${v.join(', ')}`);
  return `4 tabs ok, ${nodes} map nodes, reload restored, ${run.requests.length} request(s) (file only)`;
}

const htmlUrl = pathToFileURL(htmlPath).href;
const bundled = await launch();
try {
  await check('JPEG', 'Chromium <img> (as .jpg)', async () => {
    assert(bundled, 'Playwright Chromium not installed');
    const ctx = await bundled.newContext();
    const page = await ctx.newPage();
    await page.goto(pathToFileURL(jpgPath).href);
    const size = await page.evaluate(() => [
      document.images[0]?.naturalWidth,
      document.images[0]?.naturalHeight,
    ]);
    await ctx.close();
    assert(size[0] === 1200 && size[1] === 1500, `naturalWidth ${size[0]}`);
    return 'naturalWidth 1200';
  });
  await check('HTML', 'Chromium (Playwright) file:// offline', async () => {
    assert(bundled, 'Playwright Chromium not installed');
    const { context, page, run } = await openOffline(bundled, htmlUrl);
    try {
      return await exerciseGuide(page, run, htmlUrl, 'polyglot-html-chromium');
    } finally {
      await context.close();
    }
  });
  await check('HTML', 'Chromium mobile 375 px', async () => {
    assert(bundled, 'Playwright Chromium not installed');
    const { context, page, run } = await openOffline(bundled, htmlUrl, { width: 375, height: 812 });
    try {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert(overflow <= 0, `horizontal overflow ${overflow}px`);
      return await exerciseGuide(page, run, htmlUrl, 'polyglot-html-mobile');
    } finally {
      await context.close();
    }
  });
} finally {
  await bundled?.close();
}

for (const [channel, name] of [
  ['msedge', 'Microsoft Edge'],
  ['chrome', 'Google Chrome'],
] as const) {
  const browser = await launch(channel);
  try {
    await check('HTML', `${name} (channel ${channel}) offline`, async () => {
      if (!browser) return `SKIP: ${name} not installed`;
      const version = browser.version();
      const { context, page, run } = await openOffline(browser, htmlUrl);
      try {
        const detail = await exerciseGuide(page, run, htmlUrl, `polyglot-html-${channel}`);
        return `${name} ${version}: ${detail}`;
      } finally {
        await context.close();
      }
    });
    await check('JPEG', `${name} <img>`, async () => {
      if (!browser) return `SKIP: ${name} not installed`;
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await page.goto(pathToFileURL(jpgPath).href);
      const w = await page.evaluate(() => document.images[0]?.naturalWidth);
      await page.screenshot({ path: path.join(SCREENSHOTS, `polyglot-jpg-${channel}.png`) });
      await ctx.close();
      assert(w === 1200, `naturalWidth ${w}`);
      return 'naturalWidth 1200';
    });
  } finally {
    await browser?.close();
  }
}

// -------------------------------------------------------------------------------------------
// PDF

await check('PDF', 'pdf.js (legacy build)', async () => {
  const { pages, text } = await pdfJsText(readFileSync(pdfPath));
  assert(text.includes(data.title), 'title missing');
  assert(text.includes(FILIPINO), 'Filipino text missing');
  return `${pages} pages, title + "${FILIPINO}"`;
});
await check('PDF', 'pdf-lib (from the %PDF- header)', async () => {
  const buf = readFileSync(pdfPath);
  const doc = await PDFDocument.load(buf.subarray(buf.indexOf('%PDF-')));
  assert(doc.getTitle() === data.title, `title ${doc.getTitle()}`);
  return `${doc.getPageCount()} pages, title ok`;
});

/** Opens the renamed .pdf in a real browser's built-in viewer (needs a headed window). */
async function viewerCheck(
  channel: 'msedge' | 'chrome',
  name: string,
  target = pdfPath,
  shotName = `polyglot-pdf-${channel}.png`,
) {
  if (!headed) return 'SKIP: --no-headed';
  const browser = await launch(channel, true);
  if (!browser) return `SKIP: ${name} not installed`;
  try {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(pathToFileURL(target).href);
    await page.waitForTimeout(4500);
    const shot = path.join(SCREENSHOTS, shotName);
    const png = await page.screenshot({ path: shot });
    const embed = await page.evaluate(
      () => document.querySelector('embed')?.getAttribute('type') ?? document.contentType,
    );
    await ctx.close();
    // The viewer draws a white page on a grey background; an error page or blank tab doesn't.
    const { data: px, info } = await sharp(png)
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let white = 0;
    let dark = 0;
    for (const v of px) {
      if (v >= 250) white++;
      else if (v < 100) dark++;
    }
    const whiteShare = white / (info.width * info.height);
    assert(/pdf/i.test(embed), `not shown as PDF (${embed})`);
    assert(
      whiteShare > 0.15 && dark > 500,
      `page not rendered (white ${whiteShare.toFixed(2)}, dark px ${dark})`,
    );
    return `${name} ${browser.version()} viewer rendered page 1 → ${path.basename(shot)} (look at it)`;
  } finally {
    await browser.close();
  }
}
await check('PDF', 'Microsoft Edge PDF viewer (headed)', () => viewerCheck('msedge', 'Edge'));
await check('PDF', 'Google Chrome PDF viewer (headed)', () => viewerCheck('chrome', 'Chrome'));
// D67 fallback layout (xref before the ZIP; only used for reviewers with > ~3000 objects).
const altPdf = path.join(work, 'alt-xref.pdf');
writeFileSync(altPdf, await buildNotesJpg(data, [], { pdfXref: 'before-zip' }));
await check('PDF', 'xref-before-ZIP variant: pdf.js', async () => {
  const { pages, text } = await pdfJsText(readFileSync(altPdf));
  assert(text.includes(data.title), 'title missing');
  return `${pages} pages`;
});
await check('PDF', 'xref-before-ZIP variant: Edge viewer', () =>
  viewerCheck('msedge', 'Edge', altPdf, 'polyglot-pdf-msedge-alt-xref.png'),
);

// -------------------------------------------------------------------------------------------
// ZIP

function compareExtracted(dir: string, label: string) {
  const got = listFiles(dir).sort();
  const want = expectedEntries.map((e) => e.name).sort();
  assert(JSON.stringify(got) === JSON.stringify(want), `${label} files: ${got.join(', ')}`);
  for (const e of expectedEntries) {
    assert(readFileSync(path.join(dir, e.name)).equals(e.data), `${label}: ${e.name} differs`);
  }
  return `${got.length} files byte-equal`;
}
const extractDir = (name: string) => {
  const d = path.join(work, name);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d);
  return d;
};

await check('ZIP', 'own strict reader (CRC-checked)', async () => {
  const { entries } = readZip(readFileSync(zipPath));
  entries.forEach((e, i) => assert(e.data.equals(expectedEntries[i]!.data), e.name));
  return `${entries.length} entries`;
});
const python = ['python', 'py'].find((c) => run(c, ['-I', '-c', 'print(1)']).status === 0);
await check('ZIP', 'Python zipfile (python -I)', async () => {
  if (!python) return 'SKIP: Python not installed';
  const out = extractDir('py');
  const r = run(python, [
    '-I',
    '-c',
    'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nz.extractall(sys.argv[2])\nprint(sys.version.split()[0])',
    zipPath,
    out,
  ]);
  assert(r.status === 0, r.stderr);
  return `Python ${r.stdout.trim()} testzip() clean, ${compareExtracted(out, 'python')}`;
});
await check('ZIP', '.NET ZipFile.ExtractToDirectory', async () => {
  if (process.platform !== 'win32') return 'SKIP: not Windows';
  const out = extractDir('net');
  powershell(
    `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${zipPath}', '${out}')`,
  );
  return compareExtracted(out, '.NET');
});
await check('ZIP', 'Windows tar.exe (bsdtar/libarchive)', async () => {
  const tar = 'C:\\Windows\\System32\\tar.exe';
  if (!existsSync(tar)) return 'SKIP: tar.exe not found';
  const out = extractDir('tar');
  const r = run(tar, ['-xf', zipPath, '-C', out]);
  assert(r.status === 0, r.stderr);
  return compareExtracted(out, 'tar');
});
// Off Windows: Info-ZIP unzip (if installed) extracts the copy the check below inspects.
let unzipDir: string | null = null;
await check('ZIP', 'Info-ZIP unzip', async () => {
  if (process.platform === 'win32') return 'SKIP: Windows (tar.exe covers extraction)';
  const version = run('unzip', ['-v']);
  if (version.error || version.status !== 0) return 'SKIP: unzip not installed';
  const out = extractDir('unzip');
  const r = run('unzip', ['-qq', '-o', zipPath, '-d', out]);
  assert(r.status === 0, `unzip exit ${r.status}: ${(r.stderr || r.stdout).trim()}`);
  const detail = compareExtracted(out, 'unzip');
  unzipDir = out;
  return detail;
});
await check('ZIP', 'Explorer Shell.Application (zipfldr)', async () => {
  if (process.platform !== 'win32') return 'SKIP: not Windows';
  const list = powershell(
    `$s=New-Object -ComObject Shell.Application; $ns=$s.NameSpace('${zipPath}'); if(-not $ns){throw 'no namespace'}
function Walk($f,$p){ foreach($i in $f.Items()){ if($i.IsFolder){ Walk $i.GetFolder ($p+$i.Name+'/') } else { $p+$i.Name } } }
Walk $ns ''`,
    true,
  )
    .split(/\r?\n/)
    .filter(Boolean);
  assert(list.length === expectedEntries.length, `listed ${list.length}`);
  const out = extractDir('shell');
  // CopyHere is asynchronous; 4+16 = no progress UI, yes to all. Wait until every file landed.
  powershell(
    `$s=New-Object -ComObject Shell.Application; $src=$s.NameSpace('${zipPath}'); $dst=$s.NameSpace('${out}'); $dst.CopyHere($src.Items(), 20);
$want=${expectedEntries.length}; for($t=0;$t -lt 120;$t++){ $n=(Get-ChildItem -Recurse -File '${out}' | Measure-Object).Count; if($n -ge $want){ Start-Sleep -Milliseconds 800; break }; Start-Sleep -Milliseconds 250 }`,
    true,
  );
  return `listed ${list.length}; CopyHere: ${compareExtracted(out, 'Explorer')}`;
});
await check('ZIP', '7-Zip', async () => {
  const seven = ['C:\\Program Files\\7-Zip\\7z.exe', 'C:\\Program Files (x86)\\7-Zip\\7z.exe'].find(
    existsSync,
  );
  if (!seven) return 'SKIP: 7-Zip not installed';
  const out = extractDir('7z');
  const r = run(seven, ['x', '-y', `-o${out}`, zipPath]);
  assert(r.status === 0, r.stdout);
  return compareExtracted(out, '7-Zip');
});
await check('ZIP', 'extracted study-guide.html + reviewer.pdf valid', async () => {
  // Windows: the files tar.exe extracted. Elsewhere: the files unzip extracted; with no
  // extractor this is a SKIP (never a PASS on files nobody extracted).
  let dir: string;
  if (process.platform === 'win32') dir = path.join(work, 'tar');
  else if (unzipDir) dir = unzipDir;
  else return 'SKIP: no ZIP extractor ran on this machine (install unzip)';
  const html = readFileSync(path.join(dir, 'study-guide.html'));
  const embedded = extractEmbeddedStudyData(html);
  assert(embedded?.title === data.title, 'study-guide.html data');
  const { pages, text } = await pdfJsText(readFileSync(path.join(dir, 'reviewer.pdf')));
  assert(text.includes(FILIPINO), 'reviewer.pdf text');
  const shot = await launch();
  try {
    assert(shot, 'Chromium missing');
    const url = pathToFileURL(path.join(dir, 'study-guide.html')).href;
    const { context, page, run: r } = await openOffline(shot, url);
    const mode = await page.evaluate(() => document.compatMode);
    assert(mode === 'CSS1Compat', mode);
    assert(r.errors.length === 0, r.errors.join(' | '));
    await context.close();
  } finally {
    await shot?.close();
  }
  return `study-guide.html runs (standards mode), reviewer.pdf ${pages} pages`;
});

// -------------------------------------------------------------------------------------------
// Other PDF readers present on this machine (not automated beyond detection)

const others = [
  ['Adobe Acrobat/Reader', ['C:\\Program Files\\Adobe', 'C:\\Program Files (x86)\\Adobe']],
  [
    'SumatraPDF',
    ['C:\\Program Files\\SumatraPDF', path.join(process.env.LOCALAPPDATA ?? '', 'SumatraPDF')],
  ],
] as const;
for (const [name, dirs] of others) {
  const found = dirs.find((d) => d && existsSync(d));
  console.log(
    `NOTE  ${name}: ${found ? `installed at ${found} (not automated)` : 'not installed'}`,
  );
}

if (!process.argv.includes('--keep')) rmSync(work, { recursive: true, force: true });
const fails = results.filter((r) => r.status === 'FAIL');
const skips = results.filter((r) => r.status === 'SKIP');
console.log(
  `\n${results.length - fails.length - skips.length} passed, ${fails.length} failed, ${skips.length} skipped`,
);
if (fails.length > 0) process.exit(1);
