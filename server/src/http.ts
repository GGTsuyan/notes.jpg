import type { Server } from 'node:http';
import type { Config } from './config.js';

/**
 * Slow-client protection (D80): a client must send its headers within HEADERS_TIMEOUT_MS and
 * its whole request (upload included) within REQUEST_TIMEOUT_MS; idle sockets are closed.
 */
export function applyServerTimeouts(server: Server, config: Config): void {
  server.headersTimeout = config.server.headersTimeoutMs;
  server.requestTimeout = config.server.requestTimeoutMs;
  // Socket inactivity: longer than the slowest legitimate wait (an AI call or a build).
  server.setTimeout(Math.max(config.gemini.timeoutMs, config.concurrency.exportTimeoutMs) + 30_000);
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 100;
}
