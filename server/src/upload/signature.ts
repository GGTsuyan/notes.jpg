/** File kinds accepted for upload, identified by their leading bytes ("magic numbers"). */
export type DetectedKind = 'jpeg' | 'png' | 'pdf';

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

function startsWith(buffer: Uint8Array, signature: readonly number[]): boolean {
  if (buffer.length < signature.length) return false;
  return signature.every((byte, i) => buffer[i] === byte);
}

/**
 * Detects the real file type from its content. The client's MIME type and file extension are
 * never trusted: a text file renamed to `.jpg` returns `null`.
 */
export function detectFileKind(buffer: Uint8Array): DetectedKind | null {
  if (startsWith(buffer, JPEG)) return 'jpeg';
  if (startsWith(buffer, PNG)) return 'png';
  if (startsWith(buffer, PDF)) return 'pdf';
  return null;
}
