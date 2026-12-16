import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/errors.js';
import { prepareUpload, type UploadedFile } from '../src/upload/prepare.js';
import { detectFileKind } from '../src/upload/signature.js';
import {
  corruptPdf,
  makeEncryptedPdf,
  makeJpeg,
  makePdf,
  makePng,
  spoofedJpeg,
} from './fixtures.js';

function upload(originalname: string, buffer: Buffer, mimetype = ''): UploadedFile {
  return { originalname, buffer, mimetype, size: buffer.length };
}

async function rejection(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    return err as HttpError;
  }
  throw new Error('expected rejection');
}

describe('detectFileKind', () => {
  it('detects JPEG, PNG and PDF by magic bytes only', async () => {
    expect(detectFileKind(await makeJpeg(10, 10))).toBe('jpeg');
    expect(detectFileKind(await makePng(10, 10))).toBe('png');
    expect(detectFileKind(await makePdf(1))).toBe('pdf');
    expect(detectFileKind(spoofedJpeg)).toBeNull();
    expect(detectFileKind(Buffer.from([0xff, 0xd8]))).toBeNull(); // too short
    expect(detectFileKind(Buffer.from('GIF89a'))).toBeNull();
  });
});

describe('prepareUpload', () => {
  it('compresses images to JPEG ≤ 2000px, flattens alpha and numbers pages in order', async () => {
    const big = await makePng(3000, 4000);
    const result = await prepareUpload([
      upload('page one.png', big, 'image/png'),
      upload('two.jpg', await makeJpeg(800, 600), 'image/jpeg'),
      upload('lecture.pdf', await makePdf(3), 'application/pdf'),
    ]);
    expect(result.files.map((f) => [f.sourceName, f.kind, f.mimeType, f.firstPage])).toEqual([
      ['page one.png', 'image', 'image/jpeg', 1],
      ['two.jpg', 'image', 'image/jpeg', 2],
      ['lecture.pdf', 'pdf', 'application/pdf', 3],
    ]);
    const meta = await sharp(result.files[0]!.data).metadata();
    expect(meta.format).toBe('jpeg');
    expect(Math.max(meta.width!, meta.height!)).toBe(2000);
    expect(meta.hasAlpha).toBe(false);
    // Small images are not enlarged.
    const small = await sharp(result.files[1]!.data).metadata();
    expect([small.width, small.height]).toEqual([800, 600]);
    expect(result.pages).toEqual([
      { pageNumber: 1, sourceName: 'page one.png' },
      { pageNumber: 2, sourceName: 'two.jpg' },
      { pageNumber: 3, sourceName: 'lecture.pdf (page 1)' },
      { pageNumber: 4, sourceName: 'lecture.pdf (page 2)' },
      { pageNumber: 5, sourceName: 'lecture.pdf (page 3)' },
    ]);
  });

  it('auto-rotates by EXIF orientation and strips metadata', async () => {
    const rotated = await makeJpeg(400, 200, { orientation: 6 });
    expect((await sharp(rotated).metadata()).orientation).toBe(6);
    const { files } = await prepareUpload([upload('sideways.jpg', rotated)]);
    const meta = await sharp(files[0]!.data).metadata();
    expect([meta.width, meta.height]).toEqual([200, 400]);
    expect(meta.orientation).toBeUndefined();
    expect(meta.exif).toBeUndefined();
  });

  it('rejects a text file renamed to .jpg (415, names the file)', async () => {
    const err = await rejection(prepareUpload([upload('notes.jpg', spoofedJpeg, 'image/jpeg')]));
    expect(err.status).toBe(415);
    expect(err.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(err.message).toContain('notes.jpg');
  });

  it('rejects content that does not match the declared type', async () => {
    const err = await rejection(prepareUpload([upload('scan.pdf', await makeJpeg(10, 10))]));
    expect(err.status).toBe(415);
    expect(err.message).toContain('scan.pdf');
  });

  it('uses the MIME type when the name has no extension', async () => {
    const { files } = await prepareUpload([
      upload('clipboard', await makePng(20, 20), 'image/png'),
    ]);
    expect(files[0]!.kind).toBe('image');
  });

  it('rejects encrypted and corrupt PDFs with a friendly message', async () => {
    const enc = await rejection(prepareUpload([upload('locked.pdf', makeEncryptedPdf())]));
    expect(enc.status).toBe(400);
    expect(enc.code).toBe('VALIDATION_ERROR');
    expect(enc.message).toMatch(/“locked\.pdf” is password-protected/);

    const bad = await rejection(prepareUpload([upload('broken.pdf', corruptPdf)]));
    expect(bad.status).toBe(400);
    expect(bad.message).toMatch(/“broken\.pdf” couldn’t be opened/);
  });

  it('rejects damaged images', async () => {
    const truncated = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
    const err = await rejection(prepareUpload([upload('photo.jpg', truncated)]));
    expect(err.status).toBe(400);
    expect(err.message).toContain('photo.jpg');
  });

  it('enforces the total page limit across files', async () => {
    const err = await rejection(
      prepareUpload([upload('a.pdf', await makePdf(3)), upload('b.pdf', await makePdf(3))], {
        maxTotalPages: 5,
      }),
    );
    expect(err.status).toBe(400);
    expect(err.message).toMatch(/6 pages.*limit is 5/);
  });

  it('rejects PDFs too large to send inline (413)', async () => {
    const pdf = await makePdf(2);
    const err = await rejection(
      prepareUpload([upload('huge.pdf', pdf)], { maxInlineBytes: pdf.length }),
    );
    expect(err.status).toBe(413);
    expect(err.code).toBe('PAYLOAD_TOO_LARGE');
    expect(err.message).toContain('huge.pdf');
  });

  it('rejects an empty upload and empty files', async () => {
    expect((await rejection(prepareUpload([]))).status).toBe(400);
    expect((await rejection(prepareUpload([upload('a.png', Buffer.alloc(0))]))).message).toContain(
      'a.png',
    );
  });
});
