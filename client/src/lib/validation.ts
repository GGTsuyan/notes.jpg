import { detectKind, fileSignature, formatBytes, type UploadKind } from './files';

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
    if (file.size > limits.maxFileBytes) {
      errors.push(
        `${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.maxFileBytes)} per file.`,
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
