import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';

/** Real JPEG generated with sharp (optionally with an EXIF orientation tag). */
export async function makeJpeg(
  width = 400,
  height = 300,
  options: { orientation?: number; color?: string } = {},
): Promise<Buffer> {
  let image = sharp({
    create: { width, height, channels: 3, background: options.color ?? '#fffef6' },
  }).jpeg({ quality: 90 });
  if (options.orientation) image = image.withMetadata({ orientation: options.orientation });
  return image.toBuffer();
}

/** Real PNG (with alpha) generated with sharp. */
export async function makePng(width = 300, height = 400): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { r: 255, g: 255, b: 240, alpha: 0.5 } },
  })
    .png()
    .toBuffer();
}

/** Real PDF with `pages` pages generated with pdf-lib. */
export async function makePdf(pages = 2): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([300, 400]);
    page.drawText(`Notes page ${i + 1}`, { x: 40, y: 340, size: 18 });
  }
  return Buffer.from(await doc.save());
}

/** Builds a PDF from raw object bodies with a correct xref table. */
function rawPdf(objects: string[], trailerExtra = ''): Buffer {
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailerExtra}>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A PDF whose trailer declares standard-security encryption (password-protected). */
export function makeEncryptedPdf(): Buffer {
  return rawPdf(
    [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>',
      `<< /Filter /Standard /V 1 /R 2 /O (${'x'.repeat(32)}) /U (${'y'.repeat(32)}) /P -44 >>`,
    ],
    '/Encrypt 4 0 R /ID [<0123456789abcdef0123456789abcdef> <0123456789abcdef0123456789abcdef>] ',
  );
}

/** Starts with the PDF signature but is not a PDF. */
export const corruptPdf = Buffer.from('%PDF-1.7\nthis is not really a pdf\n%%EOF\n', 'latin1');

/** Plain text pretending to be a photo. */
export const spoofedJpeg = Buffer.from('Definitely notes, trust me.\n', 'utf8');
