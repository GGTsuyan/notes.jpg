/**
 * "Lighter use": photos are shrunk in the browser (Web Worker + OffscreenCanvas) before they are
 * sent, so /api/process receives a ~2000 px JPEG instead of a multi-MB phone photo. The request
 * body is captured with page.route and the image inside it is decoded again in the browser.
 */
import { expect, test, type Page } from '@playwright/test';

interface Generated {
  bytes: Buffer;
}

/** Draws a photo-like test image in the page (gradient + noise) and returns its encoded bytes. */
async function generateImage(
  page: Page,
  opts: { width: number; height: number; type: 'image/jpeg' | 'image/png'; transparent?: boolean },
): Promise<Generated> {
  const b64 = await page.evaluate(async ({ width, height, type, transparent }) => {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(width, height);
    const d = img.data;
    let seed = 1234567;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 60 - 30;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        d[i] = (x / width) * 200 + rand();
        d[i + 1] = (y / height) * 200 + rand();
        d[i + 2] = 120 + rand();
        // Transparent PNG: the left half is fully transparent.
        d[i + 3] = transparent && x < width / 2 ? 0 : 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const blob = await canvas.convertToBlob({ type, quality: 0.95 });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) {
      bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }, opts);
  return { bytes: Buffer.from(b64, 'base64') };
}

/** Inserts an EXIF APP1 segment with Orientation = 6 (rotate 90° CW to display) after SOI. */
function withExifOrientation6(jpeg: Buffer): Buffer {
  const tiff = Buffer.from([
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08, // big-endian TIFF header, IFD at 8
    0x00,
    0x01, // 1 entry
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    0x06,
    0x00,
    0x00, // Orientation=6
    0x00,
    0x00,
    0x00,
    0x00, // no next IFD
  ]);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);
  const len = payload.length + 2;
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, len >> 8, len & 0xff]), payload]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

interface Part {
  name: string;
  filename: string;
  contentType: string;
  data: Buffer;
}

function parseMultipart(body: Buffer, contentType: string): Part[] {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  if (!boundary) throw new Error(`No boundary in ${contentType}`);
  const delim = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  const parts: Part[] = [];
  let start = body.indexOf(delim);
  while (start >= 0) {
    const next = body.indexOf(delim, start + delim.length);
    if (next < 0) break;
    const chunk = body.subarray(start + delim.length + 2, next - 2); // skip CRLF … CRLF
    const headerEnd = chunk.indexOf('\r\n\r\n');
    const headers = chunk.subarray(0, headerEnd).toString('utf8');
    parts.push({
      name: /name="([^"]*)"/.exec(headers)?.[1] ?? '',
      filename: /filename="([^"]*)"/.exec(headers)?.[1] ?? '',
      contentType: /content-type:\s*([^\r\n]+)/i.exec(headers)?.[1]?.trim() ?? '',
      data: chunk.subarray(headerEnd + 4),
    });
    start = next;
  }
  return parts;
}

/** Captures the next /api/process request body (answered with an error; no AI here). */
function captureProcess(page: Page) {
  return new Promise<{ size: number; parts: Part[] }>((resolve) => {
    void page.route('**/api/process', async (route) => {
      const req = route.request();
      const body = req.postDataBuffer() ?? Buffer.alloc(0);
      resolve({ size: body.length, parts: parseMultipart(body, req.headers()['content-type']!) });
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'AI_NOT_CONFIGURED', message: 'no key' } }),
      });
    });
  });
}

/** Decodes a JPEG in the page: size and the RGB of one pixel. */
async function inspect(page: Page, data: Buffer, px: { x: number; y: number }) {
  return page.evaluate(
    async ({ b64, x, y }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
      return { width: bmp.width, height: bmp.height, rgb: [r, g, b] };
    },
    { b64: data.toString('base64'), ...px },
  );
}

test.describe('lighter uploads: photos are shrunk in the browser', () => {
  test('a 4000×5333 photo (>5 MB) is sent as a ~2000 px JPEG', async ({ page }) => {
    await page.goto('/');
    const photo = await generateImage(page, { width: 4000, height: 5333, type: 'image/jpeg' });
    expect(photo.bytes.length).toBeGreaterThan(5 * 1024 * 1024);

    const workerScripts: string[] = [];
    page.on('request', (r) => {
      if (/shrink\.worker/.test(r.url())) workerScripts.push(r.url());
    });
    const captured = captureProcess(page);
    await page.getByLabel('Upload notes').setInputFiles({
      name: 'big-photo.jpg',
      mimeType: 'image/jpeg',
      buffer: photo.bytes,
    });
    await expect(page).toHaveURL(/\/preview$/);
    await page.getByRole('button', { name: 'Process notes' }).click();
    const { size, parts } = await captured;
    await expect(page.getByRole('alert')).toContainText('isn’t set up on this server yet');

    const files = parts.filter((p) => p.name === 'files');
    expect(files).toHaveLength(1);
    const sent = files[0]!;
    expect(sent.filename).toBe('big-photo.jpg');
    expect(sent.contentType).toBe('image/jpeg');
    expect([...sent.data.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(size).toBeLessThan(photo.bytes.length / 4);
    const decoded = await inspect(page, sent.data, { x: 0, y: 0 });
    expect([decoded.width, decoded.height]).toEqual([1500, 2000]);
    // Shrunk off the main thread, in the Web Worker (allowed by the CSP's worker-src 'self').
    expect(workerScripts.length).toBeGreaterThan(0);
    console.log(
      `[lighter-uploads] ${photo.bytes.length} B photo → ${sent.data.length} B sent (${(
        (100 * sent.data.length) /
        photo.bytes.length
      ).toFixed(1)}%)`,
    );
  });

  test('EXIF orientation is applied: a sideways-stored photo is sent upright', async ({ page }) => {
    await page.goto('/');
    // Stored landscape 4000×3000 with Orientation=6 → displayed portrait 3000×4000.
    const stored = await generateImage(page, { width: 4000, height: 3000, type: 'image/jpeg' });
    const captured = captureProcess(page);
    await page.getByLabel('Upload notes').setInputFiles({
      name: 'sideways.jpg',
      mimeType: 'image/jpeg',
      buffer: withExifOrientation6(stored.bytes),
    });
    await page.getByRole('button', { name: 'Process notes' }).click();
    const sent = (await captured).parts.find((p) => p.name === 'files')!;
    const decoded = await inspect(page, sent.data, { x: 0, y: 0 });
    expect([decoded.width, decoded.height]).toEqual([1500, 2000]);
  });

  test('a transparent PNG is flattened onto white and sent as <name>.jpg', async ({ page }) => {
    await page.goto('/');
    const png = await generateImage(page, {
      width: 3000,
      height: 2000,
      type: 'image/png',
      transparent: true,
    });
    const captured = captureProcess(page);
    await page.getByLabel('Upload notes').setInputFiles({
      name: 'diagram.png',
      mimeType: 'image/png',
      buffer: png.bytes,
    });
    await page.getByRole('button', { name: 'Process notes' }).click();
    const { size, parts } = await captured;
    const sent = parts.find((p) => p.name === 'files')!;
    expect(sent.filename).toBe('diagram.jpg');
    expect(sent.contentType).toBe('image/jpeg');
    expect(size).toBeLessThan(png.bytes.length);
    const decoded = await inspect(page, sent.data, { x: 100, y: 600 }); // transparent half
    expect([decoded.width, decoded.height]).toEqual([2000, 1333]);
    for (const channel of decoded.rgb) expect(channel).toBeGreaterThan(245);
  });

  test('a small image is sent unchanged', async ({ page }) => {
    await page.goto('/');
    const small = await generateImage(page, { width: 800, height: 600, type: 'image/jpeg' });
    const captured = captureProcess(page);
    await page.getByLabel('Upload notes').setInputFiles({
      name: 'small.jpg',
      mimeType: 'image/jpeg',
      buffer: small.bytes,
    });
    await page.getByRole('button', { name: 'Process notes' }).click();
    const sent = (await captured).parts.find((p) => p.name === 'files')!;
    expect(sent.filename).toBe('small.jpg');
    expect(sent.data.equals(small.bytes)).toBe(true);
  });
});
