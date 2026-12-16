/**
 * TEST-ONLY stand-in for the Phase 7 polyglot assembler: wraps the HTML layer the way the real
 * notes.jpg file will (SOI + COM segment holding the HTML prefix, JPEG data, then the app,
 * then an unclosed comment followed by binary bytes) so the study app can be tested in the
 * exact parsing conditions (quirks mode, stray text, early <body>). Not a real PDF/ZIP.
 */
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { renderPolyglotHtmlLayer } from '../src/exports/html.js';
import type { StudyData } from '@notes-jpg/shared';

const enc = (s: string) => Buffer.from(s, 'utf8');

/** True if bytes contain something that would end an HTML comment early. */
export function closesComment(bytes: Buffer): boolean {
  return bytes.includes(enc('-->')) || bytes.includes(enc('--!>'));
}

/** A real JPEG (noisy, so the scan data is varied) without "-->" / "--!>" in it. */
async function cleanJpeg(): Promise<Buffer> {
  for (let quality = 85; quality > 50; quality--) {
    const jpeg = await sharp({
      create: {
        width: 240,
        height: 300,
        channels: 3,
        background: '#FAFAF8',
        noise: { type: 'gaussian', mean: 200, sigma: 40 },
      },
    })
      .jpeg({ quality, mozjpeg: false })
      .toBuffer();
    if (!closesComment(jpeg)) return jpeg;
  }
  throw new Error('could not make a JPEG without a comment terminator');
}

/** JPEG data after SOI and the APPn segments. */
function jpegBody(jpeg: Buffer): Buffer {
  let i = 2;
  while (jpeg[i] === 0xff && jpeg[i + 1]! >= 0xe0 && jpeg[i + 1]! <= 0xef) {
    i += 2 + jpeg.readUInt16BE(i + 2);
  }
  return jpeg.subarray(i);
}

/** Random bytes that never contain "-->" or "--!>". */
export function cleanRandomBytes(length: number): Buffer {
  const bytes = randomBytes(length);
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x2d && bytes[i + 1] === 0x2d) bytes[i + 1] = 0x2e;
  }
  return bytes;
}

export interface PolyglotSimOptions {
  /** Extra bytes appended after the trailing `<!--` (default: 32 KB of clean random bytes). */
  trailer?: Buffer;
}

export async function simulatePolyglot(
  data: StudyData,
  { trailer = cleanRandomBytes(32 * 1024) }: PolyglotSimOptions = {},
): Promise<Buffer> {
  const layer = renderPolyglotHtmlLayer(data);
  const comText = enc(`${layer.comPrefix}<!--\n%PDF-1.7\n%âãÏÓ\n`);
  const com = Buffer.alloc(4);
  com.writeUInt16BE(0xfffe, 0);
  com.writeUInt16BE(comText.length + 2, 2);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    com,
    comText,
    jpegBody(await cleanJpeg()),
    enc(layer.afterImage),
    trailer,
  ]);
}
