import { detectKind, fileSignature, formatBytes, type UploadKind } from './files';

/**
 * Photos are shrunk in the browser before upload (lib/shrink.ts): a 14 MB phone photo becomes a
 * ~1 MB JPEG, well under the server's per-file limit. So JPG/PNG files are accepted up to this
 * size (or the server limit, if larger) instead of the server limit; PDFs are sent as they are
 * and keep the server limit. If a big photo can't be shrunk in this browser, `prepareUploads`
 * stops before uploading with a friendly message.
 */
export const MAX_IMAGE_INPUT_BYTES = 40 * 1024 * 1024;

/** Largest file of this kind the client accepts. */
export function maxInputBytes(kind: UploadKind, limits: UploadLimits): number {
  return kind === 'image'
    ? Math.max(limits.maxFileBytes, MAX_IMAGE_INPUT_BYTES)
    : limits.maxFileBytes;
}

export interface UploadLimits {
  maxFiles: number;
  maxFileBytes: number;
}

export interface AcceptedFile {
  file: File;
  kind: UploadKind;
}

export interface ValidationResult {
  accepted: AcceptedFile[];
  /** Human-readable reasons for each rejected file (or group of files). */
  errors: string[];
}

/**
 * Client-side checks for type, size, emptiness, duplicates and total count.
 * `existing` are files already in the session (count toward the limit, used for duplicate checks).
 */
export function validateFiles(
  incoming: readonly File[],
  existing: readonly File[],
  limits: UploadLimits,
): ValidationResult {
  const accepted: AcceptedFile[] = [];
  const errors: string[] = [];
  const seen = new Set(existing.map(fileSignature));
  let overLimit = 0;

  for (const file of incoming) {
    const kind = detectKind(file);
    if (!kind) {
      errors.push(`${file.name} isn’t a JPG, PNG or PDF.`);
      continue;
    }
    if (file.size === 0) {
      errors.push(`${file.name} is empty.`);
      continue;
    }
    const maxBytes = maxInputBytes(kind, limits);
    if (file.size > maxBytes) {
      errors.push(
        kind === 'image'
          ? `${file.name} is ${formatBytes(file.size)}. Photos can be up to ${formatBytes(maxBytes)}.`
          : `${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(maxBytes)} per PDF.`,
      );
      continue;
    }
    const signature = fileSignature(file);
    if (seen.has(signature)) {
      errors.push(`${file.name} is already added.`);
      continue;
    }
    if (existing.length + accepted.length >= limits.maxFiles) {
      overLimit += 1;
      continue;
    }
    seen.add(signature);
    accepted.push({ file, kind });
  }

  if (overLimit > 0) {
    errors.push(
      `You can add up to ${limits.maxFiles} files. ${overLimit} ${overLimit === 1 ? 'file was' : 'files were'} not added.`,
    );
  }
  return { accepted, errors };
}

/** Value for `<input type="file" accept>`. Extensions included for platforms with odd MIME types. */
export const FILE_INPUT_ACCEPT = 'image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf';
