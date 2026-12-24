import type { PreparedUpload } from '../upload/prepare.js';

/** Everything the provider needs: validated, compressed files in page order. */
export type ExtractionInput = PreparedUpload;

export interface ExtractOptions {
  /** Aborted when the client disconnects. Providers also apply their own timeout. */
  signal?: AbortSignal;
  /** The built-in reader has the upload: called with how many are before it, 0 when it starts. */
  onBuiltIn?: (ahead: number) => void;
}

/**
 * An AI backend that reads note pages and returns its raw structured output (unvalidated JSON).
 * The server normalises and validates the result; providers never build StudyData themselves.
 */
export interface AiProvider {
  readonly name: string;
  extract(input: ExtractionInput, options?: ExtractOptions): Promise<unknown>;
}

export type AiFailureKind =
  /** Upstream quota / rate limit (HTTP 429, RESOURCE_EXHAUSTED). */
  | 'quota'
  /** No answer within the timeout. */
  | 'timeout'
  /** Blocked by safety filters (prompt or response). */
  | 'blocked'
  /**
   * The model stopped because its output matched published text too closely (a printed textbook
   * page copied word for word). Not a safety block: another reader may read the page (D96).
   */
  | 'recitation'
  /** Output hit the token limit (JSON truncated). */
  | 'too_long'
  /** Response was not parseable JSON. */
  | 'bad_output'
  /** The client went away; nobody is waiting for the answer. */
  | 'aborted'
  /** Upstream overloaded (HTTP 503) or unreachable, still failing after the bounded retries. */
  | 'busy'
  /** Any other upstream failure (5xx, invalid key, network). */
  | 'upstream';

/**
 * Failure raised by providers. `message` is for server logs only (never sent to clients) and must
 * not contain secrets.
 */
export class AiProviderError extends Error {
  override name = 'AiProviderError';
  constructor(
    readonly kind: AiFailureKind,
    message: string,
    readonly upstreamStatus?: number,
  ) {
    super(message);
  }
}
