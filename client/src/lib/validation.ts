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
  /** Names of files skipped because they were already added (same name, size and date). */
  duplicates: string[];
  /** Files that weren't added for another reason: wrong type, empty, too big or over the limit. */
  rejected: number;
}

export interface ValidateOptions {
  /**
   * Files that count as "already there" for the duplicate check but NOT toward `maxFiles`
   * (e.g. the pages of the notes when adding pages). Duplicates of these get `knownMessage`.
   */
  known?: readonly File[];
  knownMessage?: (name: string) => string;
}

const listNames = (names: readonly string[]) =>
  names.length <= 3
    ? names.join(', ')
    : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;

/**
 * Client-side checks for type, size, emptiness, duplicates and total count.
 * `existing` are files already in the session (count toward the limit, used for duplicate checks).
 */
export function validateFiles(
  incoming: readonly File[],
  existing: readonly File[],
  limits: UploadLimits,
  { known = [], knownMessage }: ValidateOptions = {},
): ValidationResult {
  const accepted: AcceptedFile[] = [];
  const errors: string[] = [];
  const seen = new Set(existing.map(fileSignature));
  const knownSignatures = new Set(known.map(fileSignature));
  const duplicates: string[] = [];
  const plainDuplicates: string[] = [];
  let rejected = 0;
  let overLimit = 0;

  for (const file of incoming) {
    const kind = detectKind(file);
    if (!kind) {
      errors.push(`${file.name} isn’t a JPG, PNG or PDF.`);
      rejected += 1;
      continue;
    }
    if (file.size === 0) {
      errors.push(`${file.name} is empty.`);
      rejected += 1;
      continue;
    }
    const maxBytes = maxInputBytes(kind, limits);
    if (file.size > maxBytes) {
      errors.push(
        kind === 'image'
          ? `${file.name} is ${formatBytes(file.size)}. Photos can be up to ${formatBytes(maxBytes)}.`
          : `${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(maxBytes)} per PDF.`,
      );
      rejected += 1;
      continue;
    }
    const signature = fileSignature(file);
    if (knownSignatures.has(signature) && knownMessage) {
      errors.push(knownMessage(file.name));
      duplicates.push(file.name);
      continue;
    }
    if (seen.has(signature) || knownSignatures.has(signature)) {
      duplicates.push(file.name);
      plainDuplicates.push(file.name);
      continue;
    }
    if (existing.length + accepted.length >= limits.maxFiles) {
      overLimit += 1;
      continue;
    }
    seen.add(signature);
    accepted.push({ file, kind });
  }

  // Same-file duplicates in one message: "a.jpg is already added." / "3 files are already added…".
  if (plainDuplicates.length === 1) {
    errors.push(`${plainDuplicates[0]} is already added.`);
  } else if (plainDuplicates.length > 1) {
    errors.push(
      `${plainDuplicates.length} files are already added, so they were skipped: ${listNames(plainDuplicates)}.`,
    );
  }

  if (overLimit > 0) {
    rejected += overLimit;
    errors.push(
      `You can add up to ${limits.maxFiles} files. ${overLimit} ${overLimit === 1 ? 'file was' : 'files were'} not added.`,
    );
  }
  return { accepted, errors, duplicates, rejected };
}

/** Value for `<input type="file" accept>`. Extensions included for platforms with odd MIME types. */
export const FILE_INPUT_ACCEPT = 'image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf';

const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

/**
 * One line about what happened to picked/dropped files, e.g.
 * "Added 2 files · 1 already added, skipped · 1 couldn’t be added". Empty when nothing was picked.
 */
export function summarizeAdded({
  accepted,
  duplicates,
  rejected,
}: Pick<ValidationResult, 'accepted' | 'duplicates' | 'rejected'>): string {
  const parts: string[] = [];
  if (accepted.length > 0) parts.push(`Added ${files(accepted.length)}`);
  if (duplicates.length > 0) parts.push(`${files(duplicates.length)} already added, skipped`);
  if (rejected > 0) parts.push(`${files(rejected)} couldn’t be added`);
  if (parts.length === 0) return '';
  if (accepted.length === 0) parts.unshift('No files added');
  return parts.join(' · ');
}

/** "7 more files" / "1 more file" / "no more files" left under `maxFiles`. */
export function filesLeftText(count: number, limits: UploadLimits): string {
  const left = Math.max(0, limits.maxFiles - count);
  return left === 0 ? 'no more files' : `${left} more ${left === 1 ? 'file' : 'files'}`;
}
