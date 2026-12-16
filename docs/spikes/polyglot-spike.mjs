// Spike: one file that is a valid JPEG, HTML, PDF and ZIP depending on extension.
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';

const repo = process.argv[2];
const out = process.argv[3];
const require = createRequire(path.join(repo, 'package.json'));
const sharp = require('sharp');
const { PDFDocument, StandardFonts } = require('pdf-lib');

const enc = (s) => Buffer.from(s, 'utf8');

// ---------- JPEG cover ----------
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1500"><rect width="100%" height="100%" fill="#FAFAF8"/>
<text x="100" y="220" font-family="Arial" font-size="90" font-weight="700" fill="#111">Biology Notes</text>
<text x="100" y="320" font-family="Arial" font-size="40" fill="#555">Cells · Photosynthesis</text>
<text x="100" y="1380" font-family="Arial" font-size="34" fill="#777">Rename to .html · .pdf · .zip</text></svg>`;

async function jpegWithoutDashArrow() {
  for (let q = 82; q > 60; q--) {
    const j = await sharp(Buffer.from(svg)).jpeg({ quality: q, mozjpeg: false }).toBuffer();
    if (!j.includes(enc('-->')) && !j.includes(enc('--!>'))) return j;
  }
  throw new Error('no clean jpeg');
}

// strip SOI and APPn segments; return rest starting at first non-APP marker
function jpegBody(j) {
  let i = 2;
  while (j[i] === 0xff && j[i + 1] >= 0xe0 && j[i + 1] <= 0xef) {
    const len = j.readUInt16BE(i + 2);
    i += 2 + len;
  }
  return j.subarray(i);
}

// ---------- PDF ----------
async function makePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('Biology Notes — reviewer', { x: 50, y: 780, size: 22, font });
  page.drawText('Cell: basic unit of life.', { x: 50, y: 740, size: 12, font });
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

function splitPdf(pdf) {
  const s = pdf.toString('latin1');
  const xrefPos = s.lastIndexOf('\nxref') + 1;
  const firstObj = s.search(/\n\d+ 0 obj/) + 1;
  const xrefSection = s.slice(xrefPos, s.indexOf('trailer', xrefPos));
  const trailer = s.slice(s.indexOf('trailer', xrefPos), s.indexOf('startxref', xrefPos));
  const lines = xrefSection.trim().split(/\r?\n/);
  // assume single subsection "0 N"
  const [, count] = lines[1].split(' ').map(Number);
  const entries = lines.slice(2, 2 + count).map((l) => {
    const [off, gen, t] = l.trim().split(/\s+/);
    return { off: Number(off), gen, t };
  });
  return { body: pdf.subarray(firstObj, xrefPos), firstObj, entries, trailer };
}

// ---------- ZIP (store + deflate, absolute offsets) ----------
function crc32(buf) {
  return zlib.crc32(buf) >>> 0;
}
function makeZip(files, baseOffset, comment) {
  const locals = [];
  const central = [];
  let off = baseOffset;
  for (const f of files) {
    const name = enc(f.name);
    const data = f.data;
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8); lh.writeUInt32LE(0, 10); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(0, 12);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, name, comp);
    central.push(ch, name);
    off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  eocd.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...locals, cd, eocd, comment]);
}

// ---------- assemble ----------
const jpeg = await jpegWithoutDashArrow();
const pdf = await makePdf();
const { body: pdfBody, firstObj, entries, trailer } = splitPdf(pdf);

const head = enc('<!DOCTYPE html><html><head><meta charset="utf-8"><!--\n%PDF-1.7\n%âãÏÓ\n');
const com = Buffer.concat([Buffer.from([0xff, 0xfe, 0, 0]), head]);
com.writeUInt16BE(head.length + 2, 2);
const jpegPart = Buffer.concat([Buffer.from([0xff, 0xd8]), com, jpegBody(jpeg)]);
const pdfHeaderPos = jpegPart.indexOf(enc('%PDF-'));

const app = enc(`-->
<title>Biology Notes</title>
<style>body{font:16px system-ui;background:#FAFAF8;color:#111;margin:40px}</style>
</head><body><main id="app"><h1>Biology Notes</h1><p id="s">static</p></main>
<script>document.getElementById('s').textContent='script ran';window.__ok=true;
for(const n of [...document.body.childNodes]) if(n.id!=='app'&&n.nodeName!=='SCRIPT') n.remove();</script>
</body></html>
<!--
`);

const pdfStart = jpegPart.length + app.length;
const shift = pdfStart - firstObj - pdfHeaderPos;
const zipStart = pdfStart + pdfBody.length;

let xref = `\nxref\n0 ${entries.length}\n`;
for (const e of entries) {
  const off = e.t === 'n' ? e.off + shift : e.off;
  xref += `${String(off).padStart(10, '0')} ${e.gen} ${e.t} \n`;
}
// startxref is relative to header; compute after zip size known
const zipFiles = [
  { name: 'study-guide.html', data: enc('<!doctype html><title>clean</title><p>clean copy') },
  { name: 'reviewer.pdf', data: pdf },
  { name: 'study-data.json', data: enc('{"title":"Biology Notes"}') },
];
// zip comment = xref + trailer + startxref; need its own offset → two-pass
const zipNoComment = makeZip(zipFiles, zipStart, Buffer.alloc(0));
const commentStart = zipStart + zipNoComment.length; // eocd comment starts right after eocd
const xrefAbs = commentStart + 1; // after leading '\n'
const comment = enc(`${xref}${trailer}startxref\n${xrefAbs - pdfHeaderPos}\n%%EOF\n`);
const zip = makeZip(zipFiles, zipStart, comment);

const file = Buffer.concat([jpegPart, app, pdfBody, zip]);
mkdirSync(out, { recursive: true });
for (const ext of ['jpg', 'html', 'pdf', 'zip']) writeFileSync(path.join(out, `biology-notes.${ext}`), file);
console.log('bytes', file.length, 'pdfHeaderPos', pdfHeaderPos, 'zipStart', zipStart);
console.log('jpeg has -->?', jpegPart.includes(enc('-->', 20)));
