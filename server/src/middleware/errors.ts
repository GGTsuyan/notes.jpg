import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { ApiErrorBody, ApiErrorCode } from '@notes-jpg/shared';
import { ZodError } from 'zod';
import { HttpError } from '../errors.js';

export interface Logger {
  error: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
}

function body(code: ApiErrorCode, message: string, details?: unknown): ApiErrorBody {
  return details === undefined
    ? { error: { code, message } }
    : { error: { code, message, details } };
}

/** JSON 404 for any unmatched route. */
export const notFoundHandler: RequestHandler = (_req, res) => {
  // The path is not echoed back: error messages never contain request input verbatim.
  res.status(404).json(body('NOT_FOUND', 'Route not found.'));
};

/** body-parser errors carry `type` and `status`. */
function isBodyParserError(err: unknown): err is { type: string; status: number } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    typeof (err as { type: unknown }).type === 'string' &&
    'status' in err
  );
}

export function createErrorHandler(options: {
  isProduction: boolean;
  logger?: Logger;
}): ErrorRequestHandler {
  const logger = options.logger ?? console;

  // Express identifies error handlers by arity, so `_next` must stay.
  return (err: unknown, _req, res, _next) => {
    if (res.headersSent) {
      logger.error('Error after headers were sent:', err);
      return;
    }

    // The client went away and its work was cancelled: nobody to answer, nothing to log.
    if (err instanceof Error && err.name === 'AbortError') {
      if (!res.destroyed) res.status(499).end();
      return;
    }

    if (err instanceof HttpError) {
      if (err.headers) res.set(err.headers);
      res.status(err.status).json(body(err.code, err.message, err.details));
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json(
        body(
          'VALIDATION_ERROR',
          'Request validation failed.',
          err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        ),
      );
      return;
    }

    if (isBodyParserError(err)) {
      if (err.type === 'entity.parse.failed') {
        res.status(400).json(body('BAD_REQUEST', 'Request body is not valid JSON.'));
        return;
      }
      if (err.type === 'entity.too.large') {
        res.status(413).json(body('PAYLOAD_TOO_LARGE', 'Request body is too large.'));
        return;
      }
    }

    logger.error('Unhandled error:', err);
    const message =
      options.isProduction || !(err instanceof Error)
        ? 'Something went wrong. Please try again.'
        : err.message;
    res.status(500).json(body('INTERNAL_ERROR', message));
  };
}
