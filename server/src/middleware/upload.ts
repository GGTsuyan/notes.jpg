import type { RequestHandler } from 'express';
import multer from 'multer';
import { HttpError } from '../errors.js';
import { displayName } from '../upload/prepare.js';

export interface UploadLimits {
  maxFiles: number;
  maxFileBytes: number;
}

/** Multipart field name; repeated once per file, in page order. */
export const UPLOAD_FIELD = 'files';

const mb = (bytes: number) => `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;

/** Maps multer/busboy errors to friendly `HttpError`s. */
export function toUploadHttpError(err: unknown, limits: UploadLimits): HttpError {
  if (err instanceof multer.MulterError) {
    const filename = (err as multer.MulterError & { filename?: string }).filename;
    const name = filename ? `“${displayName(filename)}”` : 'One of the files';
    switch (err.code) {
      case 'LIMIT_FILE_SIZE':
        return new HttpError(
          413,
          'PAYLOAD_TOO_LARGE',
          `${name} is larger than the ${mb(limits.maxFileBytes)} limit per file.`,
        );
      case 'LIMIT_FILE_COUNT':
        return new HttpError(
          400,
          'VALIDATION_ERROR',
          `Too many files: the limit is ${limits.maxFiles} per upload.`,
        );
      case 'LIMIT_UNEXPECTED_FILE':
        return err.field === UPLOAD_FIELD
          ? new HttpError(
              400,
              'VALIDATION_ERROR',
              `Too many files: the limit is ${limits.maxFiles} per upload.`,
            )
          : new HttpError(400, 'BAD_REQUEST', `Unexpected upload field. Send files as “files”.`);
      default:
        return new HttpError(400, 'BAD_REQUEST', 'The upload couldn’t be read. Please try again.');
    }
  }
  // busboy errors (malformed multipart, truncated body, client abort).
  return new HttpError(400, 'BAD_REQUEST', 'The upload couldn’t be read. Please try again.');
}

/**
 * Parses `multipart/form-data` into memory (no temp files, D7). Files end up in `req.files` in the
 * order they were sent. Limits are enforced while streaming, so oversized uploads stop early.
 */
export function createUploadMiddleware(limits: UploadLimits): RequestHandler {
  const handler = multer({
    storage: multer.memoryStorage(),
    // Browsers send UTF-8 file names; busboy's default (latin1) would garble "Tála.jpg".
    defParamCharset: 'utf8',
    limits: {
      files: limits.maxFiles,
      fileSize: limits.maxFileBytes,
      fields: 10,
      fieldSize: 1024,
      parts: limits.maxFiles + 10,
      headerPairs: 200,
    },
  }).array(UPLOAD_FIELD, limits.maxFiles);

  return (req, res, next) => {
    handler(req, res, (err?: unknown) => {
      if (err) next(toUploadHttpError(err, limits));
      else next();
    });
  };
}
