import type { Server } from 'node:http';
import { LOCAL_READER_TIMEOUT_MS, LOCAL_TURN_WAIT_MS } from './ai/local/index.js';
import type { Config } from './config.js';
import { PACE_WAIT_MS } from './ai/pace.js';

/** Room for the local reader (OCR on a small server) after the remote ones: its line, its work. */
const LOCAL_READER_ALLOWANCE_MS = LOCAL_TURN_WAIT_MS + LOCAL_READER_TIMEOUT_MS + 20_000;

/**
 * Socket idle timeout while an upload is being read. The socket is silent for the whole chain, and
 * the server-wide timeout only fits one slow reader: a Gemini answer that is stopped late, then the
 * Cloudflare backup, then the local reader would be cut off before the answer is sent (D96).
 */
export function processSocketTimeoutMs(config: Config): number {
  return 2 * config.gemini.timeoutMs + PACE_WAIT_MS + LOCAL_READER_ALLOWANCE_MS;
}

/**
 * Slow-client protection (D80): a client must send its headers within HEADERS_TIMEOUT_MS and
 * its whole request (upload included) within REQUEST_TIMEOUT_MS; idle sockets are closed.
 */
export function applyServerTimeouts(server: Server, config: Config): void {
  server.headersTimeout = config.server.headersTimeoutMs;
  server.requestTimeout = config.server.requestTimeoutMs;
  // Socket inactivity: longer than the slowest legitimate wait (an AI call or a build).
  // /api/process extends it once the upload is in (processSocketTimeoutMs).
  server.setTimeout(Math.max(config.gemini.timeoutMs, config.concurrency.exportTimeoutMs) + 30_000);
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 100;
}
