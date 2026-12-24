import {
  ApiErrorBodySchema,
  ClientConfigSchema,
  DEFAULT_UPLOAD_LIMITS,
  ImportResponseSchema,
  PLACE_HEADER,
  parseStudyData,
  type ClientConfig,
  type ImportSource,
  type StudyData,
} from '@notes-jpg/shared';
import { fetchWhenFree, waitForTurn, watchReading, type WaitInfo } from './line';
import { fetchWithWake } from './wake';

/** Client-side error kinds in addition to the server's `ApiErrorCode`s. */
export type ClientErrorCode = 'NETWORK_ERROR' | 'INVALID_RESPONSE' | 'ABORTED' | 'UNKNOWN';

/** Error with a friendly, user-facing `message` and the raw server code/status for logic. */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    /** Server `error.code` (e.g. `RATE_LIMITED`) or a client code (e.g. `NETWORK_ERROR`). */
    readonly code: string,
    message: string,
    /** HTTP status, or 0 when no response was received. */
    readonly status: number,
    /** Whether trying again unchanged may succeed. */
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

/** No response at all: offline (the browser knows) or the server can't be reached. */
export function networkError(couldNot: string): ApiError {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  return new ApiError(
    'NETWORK_ERROR',
    offline
      ? `You’re offline, so we couldn’t ${couldNot}. Reconnect, then try again — your notes are kept.`
      : `Couldn’t reach the server to ${couldNot}. It may still be starting up — check your connection and try again.`,
    0,
    true,
  );
}

/** 503 SERVER_BUSY / EXPORT_TIMEOUT and 5xx: shared friendly copy (null if not one of them). */
function busyOrServerError(status: number, code: string | undefined): ApiError | null {
  if (code === 'SERVER_BUSY') {
    return new ApiError(
      code,
      'The server is busy with other requests right now. Wait a few seconds, then try again.',
      status,
      true,
    );
  }
  if (code === 'EXPORT_TIMEOUT') {
    return new ApiError(
      code,
      'Making this file took too long. Try again, or remove some pages or text.',
      status,
      true,
    );
  }
  if (status === 502 || status === 503 || status === 504) {
    return new ApiError(
      code ?? 'UNAVAILABLE',
      'The server is temporarily unavailable. Please try again shortly.',
      status,
      true,
    );
  }
  return null;
}

/** Maps a server error (status + code + server message) to a friendly ApiError. */
export function toApiError(status: number, code: string | undefined, serverMessage?: string) {
  switch (code) {
    case 'AI_NOT_CONFIGURED':
      return new ApiError(
        code,
        'Reading notes isn’t set up on this server yet. Please try again later.',
        status,
        true,
      );
    case 'RATE_LIMITED':
      return new ApiError(
        code,
        serverMessage?.includes('today')
          ? serverMessage
          : 'Too many requests in a short time. Wait a minute, then try again.',
        status,
        true,
      );
    case 'QUOTA_EXCEEDED':
      return new ApiError(
        code,
        'Today’s free processing limit has been reached. Please try again tomorrow.',
        status,
        true,
      );
    case 'VALIDATION_ERROR':
    case 'BAD_REQUEST':
      return new ApiError(
        code,
        serverMessage
          ? `Some files couldn’t be accepted: ${serverMessage}`
          : 'Some files couldn’t be accepted. Check the file types and sizes, then try again.',
        status,
        false,
      );
    // For these codes the server writes a friendly message (naming the file where relevant).
    case 'PAYLOAD_TOO_LARGE':
      return new ApiError(
        code,
        serverMessage
          ? `The upload is too large: ${serverMessage}`
          : 'The upload is too large. Remove some pages or use smaller files.',
        status,
        false,
      );
    case 'UNSUPPORTED_MEDIA_TYPE':
      return new ApiError(
        code,
        serverMessage
          ? `${serverMessage} Only JPG, PNG and PDF files are supported.`
          : 'One of the files isn’t a supported JPG, PNG or PDF.',
        status,
        false,
      );
    case 'AI_ERROR':
    case 'CONTENT_DECLINED':
      return new ApiError(
        code,
        serverMessage || 'The notes couldn’t be read this time. Try again, or use clearer photos.',
        status,
        true,
      );
    // A notes.jpg export was sent for reading: the server's message says to open it instead.
    case 'IS_EXPORT':
      return new ApiError(
        code,
        serverMessage || 'This is a notes.jpg study file. Open it instead of uploading it.',
        status,
        false,
      );
    case 'NOT_FOUND':
      return new ApiError(
        code,
        'Note processing isn’t available on this server yet.',
        status,
        true,
      );
    case 'LINE_FULL':
      return new ApiError(
        code,
        serverMessage || 'It’s very busy right now. Please try again in a few minutes.',
        status,
        true,
      );
    case 'SERVER_BUSY':
      return busyOrServerError(status, code)!;
  }
  if (status === 404) {
    return new ApiError(
      'NOT_FOUND',
      'Note processing isn’t available on this server yet.',
      status,
      true,
    );
  }
  if (status === 429) return toApiError(status, 'RATE_LIMITED');
  const busy = busyOrServerError(status, code);
  if (busy) return busy;
  return new ApiError(
    code ?? 'UNKNOWN',
    'Something went wrong on the server. Please try again.',
    status,
    true,
  );
}

async function readErrorBody(res: Response): Promise<{ code?: string; message?: string }> {
  try {
    const parsed = ApiErrorBodySchema.safeParse(await res.json());
    if (parsed.success) return parsed.data.error;
  } catch {
    // Non-JSON error body (e.g. a proxy page) — fall back to the status code.
  }
  return {};
}

export type ProcessPhase = 'uploading' | 'processing';

export interface ProcessOptions {
  signal?: AbortSignal;
  /**
   * Called with `'uploading'` when the request starts and `'processing'` once the server has
   * answered and the response is being read and validated.
   */
  onPhase?: (phase: ProcessPhase) => void;
  /** Called while waiting: in the line, or for the built-in reader. Null when that is over. */
  onWait?: (wait: WaitInfo | null) => void;
  fetchImpl?: typeof fetch;
}

/** Times a lost turn is waited for again before the busy message is shown. */
const MAX_REJOINS = 5;
/** Room for the parts' headers in the announced size. */
const MULTIPART_BYTES = 64 * 1024;

/**
 * `POST /api/process` with multipart field `files` (one part per file, in page order), once it is
 * this person's turn (`line.ts`).
 * Resolves with validated StudyData; rejects with ApiError (friendly message) otherwise.
 */
export async function processNotes(
  files: readonly File[],
  { signal, onPhase, onWait, fetchImpl = fetch }: ProcessOptions = {},
): Promise<StudyData> {
  const body = new FormData();
  for (const file of files) body.append('files', file, file.name);

  onPhase?.('uploading');
  const bytes = files.reduce((n, f) => n + f.size, MULTIPART_BYTES);
  let res: Response;
  let error: { code?: string; message?: string } = {};
  try {
    for (let rejoins = 0; ; rejoins++) {
      const turn = await waitForTurn(bytes, { signal, fetchImpl, onWait });
      if (turn instanceof Response) {
        res = turn;
        error = await readErrorBody(res);
        break;
      }
      const watching = new AbortController();
      if (turn !== undefined) {
        void watchReading(turn, { signal: watching.signal, fetchImpl, onWait });
      }
      try {
        res = await fetchWithWake(fetchImpl, '/api/process', {
          method: 'POST',
          body,
          signal,
          headers: {
            Accept: 'application/json',
            ...(turn === undefined ? {} : { [PLACE_HEADER]: turn }),
          },
        });
      } finally {
        watching.abort();
      }
      if (res.ok) break;
      error = await readErrorBody(res);
      // The turn was lost on the way: back in line.
      if (error.code !== 'SERVER_BUSY' || turn === undefined || rejoins >= MAX_REJOINS) break;
    }
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new ApiError('ABORTED', 'Processing was cancelled.', 0, true);
    }
    throw networkError('send your pages');
  }

  if (!res.ok) throw toApiError(res.status, error.code, error.message);

  onPhase?.('processing');
  return readStudyData(res, signal);
}

/** The validated StudyData of a `{ data }` answer. */
async function readStudyData(res: Response, signal?: AbortSignal): Promise<StudyData> {
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    // Cancelled while the answer was still arriving: that's a cancel, not a bad answer.
    if (signal?.aborted) throw new ApiError('ABORTED', 'Processing was cancelled.', 0, true);
    throw invalidResponse(res.status);
  }
  const data = (json as { data?: unknown } | null)?.data;
  const parsed = parseStudyData(data);
  if (!parsed.success) throw invalidResponse(res.status);
  return parsed.data;
}

/** What the student typed for one uploaded file. */
export interface TypedPage {
  name: string;
  /** Pages of a PDF; 1 for a photo. */
  pageCount: number;
  text: string;
}

/** `POST /api/text`: a study set from typed text, when no reader could read the pages (D99). */
export async function processTypedNotes(
  files: readonly TypedPage[],
  { signal, fetchImpl = fetch }: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<StudyData> {
  let res: Response;
  try {
    res = await fetchWithWake(fetchImpl, '/api/text', {
      method: 'POST',
      body: JSON.stringify({ files }),
      signal,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    });
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new ApiError('ABORTED', 'Processing was cancelled.', 0, true);
    }
    throw networkError('send your text');
  }
  if (!res.ok) {
    const { code, message } = await readErrorBody(res);
    if (code === 'VALIDATION_ERROR' && message) throw new ApiError(code, message, res.status, true);
    throw toApiError(res.status, code, message);
  }
  return readStudyData(res, signal);
}

/** True when a reader answered but found nothing on any page. */
export function foundNothing(data: StudyData): boolean {
  return (
    data.pages.every((p) => !p.extractedText.trim()) &&
    data.topics.length + data.definitions.length + data.flashcards.length + data.quiz.length === 0
  );
}

/** Failures after which typing the text is offered: no reader could read the pages. Not after a
 * safety stop (CONTENT_DECLINED), and not for a problem with the upload or the connection. */
const TYPING_HELPS = new Set([
  'AI_ERROR',
  'AI_NOT_CONFIGURED',
  'QUOTA_EXCEEDED',
  'NO_TEXT',
  'LINE_FULL',
]);
export const canTypeInstead = (code: string | undefined) =>
  code !== undefined && TYPING_HELPS.has(code);

function invalidResponse(status: number) {
  return new ApiError(
    'INVALID_RESPONSE',
    'The server sent back something unexpected. Please try again.',
    status,
    true,
  );
}

/** `jpg` is the notes.jpg flagship: one file that is also .html, .pdf and .zip (D43, D69). */
export type ExportFormat = 'jpg' | 'html' | 'pdf' | 'docx' | 'zip';

export interface ExportOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /**
   * `zip` and `jpg` only: the user's uploaded files (JPG/PNG/PDF), packed as `originals/page-N.<ext>`.
   * When present the request is multipart (`data` = StudyData JSON, `originals` = files);
   * otherwise it is plain JSON like every other format (D62).
   */
  originals?: readonly File[];
}

/**
 * `POST /api/export/<format>` with validated StudyData (from `prepareExportData`). Resolves with
 * the generated file; rejects with ApiError (friendly, export-specific message) otherwise.
 */
export async function exportStudyFile(
  format: ExportFormat,
  data: StudyData,
  { signal, fetchImpl = fetch, originals = [] }: ExportOptions = {},
): Promise<Blob> {
  let res: Response;
  let init: RequestInit;
  if ((format === 'zip' || format === 'jpg') && originals.length > 0) {
    const form = new FormData();
    form.append('data', JSON.stringify(data));
    for (const file of originals) form.append('originals', file, file.name);
    init = { method: 'POST', body: form, signal }; // browser sets the multipart boundary
  } else {
    init = {
      method: 'POST',
      body: JSON.stringify(data),
      signal,
      headers: { 'Content-Type': 'application/json' },
    };
  }
  try {
    res = await fetchWhenFree(fetchImpl, `/api/export/${format}`, init);
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new ApiError('ABORTED', 'The export was cancelled.', 0, true);
    }
    throw networkError('make the file');
  }
  if (!res.ok) {
    const { code } = await readErrorBody(res);
    if (code === 'VALIDATION_ERROR' || code === 'BAD_REQUEST') {
      throw new ApiError(
        code,
        'Some of the notes couldn’t be used for the file. Go back to review, check the fields, then try again.',
        res.status,
        false,
      );
    }
    if (code === 'PAYLOAD_TOO_LARGE' || res.status === 413) {
      throw new ApiError(
        'PAYLOAD_TOO_LARGE',
        'These notes are too large to export in one file. Remove some pages or text, then try again.',
        res.status,
        false,
      );
    }
    if (code === 'UNSUPPORTED_MEDIA_TYPE' || res.status === 415) {
      throw new ApiError(
        'UNSUPPORTED_MEDIA_TYPE',
        'One of your original files couldn’t be added to the package. Remove it and try again.',
        res.status,
        false,
      );
    }
    if (code === 'RATE_LIMITED' || res.status === 429) throw toApiError(res.status, 'RATE_LIMITED');
    const busy = busyOrServerError(res.status, code);
    if (busy) throw busy;
    if (res.status === 404) {
      throw new ApiError(
        'NOT_FOUND',
        'This format isn’t available on this server yet.',
        res.status,
        false,
      );
    }
    throw new ApiError(
      code ?? 'UNKNOWN',
      'The file couldn’t be made this time. Please try again.',
      res.status,
      true,
    );
  }
  try {
    return await res.blob();
  } catch {
    throw invalidResponse(res.status);
  }
}

export interface ImportedFile {
  data: StudyData;
  source: ImportSource;
  /** Original page files restored from the export (`originals/` in its ZIP layer). */
  originals: File[];
  originalsOmitted: number;
  notice?: string;
}

const ORIGINAL_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf',
};

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * `POST /api/import` with ONE previously exported file (multipart field `file`). The server
 * extracts the embedded study data without AI and without running anything; the result is
 * validated again here with the strict schema. Rejects with a friendly ApiError.
 */
export async function importStudyFile(
  file: File,
  { signal, fetchImpl = fetch }: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<ImportedFile> {
  const body = new FormData();
  body.append('file', file, file.name);
  let res: Response;
  try {
    res = await fetchWhenFree(fetchImpl, '/api/import', {
      method: 'POST',
      body,
      signal,
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new ApiError('ABORTED', 'Opening the file was cancelled.', 0, true);
    }
    throw networkError('open the file');
  }
  if (!res.ok) {
    const { code, message } = await readErrorBody(res);
    switch (code) {
      case 'NOT_AN_EXPORT':
      case 'UNSUPPORTED_EXPORT_VERSION':
      case 'INVALID_EXPORT':
        throw new ApiError(
          code,
          message || 'This file isn’t a notes.jpg export.',
          res.status,
          false,
        );
      case 'PAYLOAD_TOO_LARGE':
        throw new ApiError(code, message || 'This file is too large to open.', res.status, false);
      case 'VALIDATION_ERROR':
      case 'BAD_REQUEST':
        throw new ApiError(
          code,
          message || 'The file couldn’t be read. Please try again.',
          res.status,
          false,
        );
    }
    if (res.status === 404) {
      throw new ApiError(
        'NOT_FOUND',
        'Opening notes.jpg files isn’t available on this server yet.',
        res.status,
        false,
      );
    }
    if (code === 'RATE_LIMITED' || res.status === 429) throw toApiError(res.status, 'RATE_LIMITED');
    const busy = busyOrServerError(res.status, code);
    if (busy) throw busy;
    throw new ApiError(
      code ?? 'UNKNOWN',
      'The file couldn’t be opened this time. Please try again.',
      res.status,
      true,
    );
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw invalidResponse(res.status);
  }
  const envelope = ImportResponseSchema.safeParse(json);
  if (!envelope.success) throw invalidResponse(res.status);
  const data = parseStudyData(envelope.data.data);
  if (!data.success) throw invalidResponse(res.status);
  const originals = envelope.data.originals.map((o, i) => {
    const name = /^[\w.-]{1,120}$/.test(o.name) ? o.name : `page-${i + 1}.${ORIGINAL_EXT[o.type]}`;
    return new File([base64ToBytes(o.data)], name, { type: o.type });
  });
  return {
    data: data.data,
    source: envelope.data.source,
    originals,
    originalsOmitted: envelope.data.originalsOmitted,
    ...(envelope.data.notice ? { notice: envelope.data.notice } : {}),
  };
}

const FALLBACK_CONFIG: ClientConfig = {
  aiConfigured: false,
  limits: {
    ...DEFAULT_UPLOAD_LIMITS,
    acceptedTypes: ['image/jpeg', 'image/png', 'application/pdf'],
  },
};

/** `GET /api/config`; returns null if the server can't be reached or answers unexpectedly. */
export async function fetchClientConfig(
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<ClientConfig | null> {
  try {
    const res = await fetchImpl('/api/config', { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const parsed = ClientConfigSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export { FALLBACK_CONFIG };
