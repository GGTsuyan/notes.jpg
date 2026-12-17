import {
  AiProviderError,
  type AiProvider,
  type ExtractOptions,
  type ExtractionInput,
} from './provider.js';

export interface FallbackLogger {
  warn(message: string): void;
}

/**
 * Tries providers in order and returns the first answer. Same output shape as any provider, so the
 * result still goes through normalize + StudyData validation.
 *
 * - `aborted` (client left) and `blocked` (safety) stop the chain.
 * - `timeout` skips the remaining providers marked `remote` and goes to the first local one, so
 *   the request does not stack several long waits.
 * - Every other failure moves on to the next provider.
 */
export class FallbackProvider implements AiProvider {
  readonly name: string;

  constructor(
    private readonly providers: readonly { provider: AiProvider; remote: boolean }[],
    private readonly logger: FallbackLogger = console,
  ) {
    if (providers.length === 0) throw new Error('FallbackProvider needs at least one provider');
    this.name = providers.map((p) => p.provider.name).join('>');
  }

  async extract(input: ExtractionInput, options: ExtractOptions = {}): Promise<unknown> {
    let skipRemote = false;
    let last: AiProviderError | undefined;
    for (const [i, { provider, remote }] of this.providers.entries()) {
      if (skipRemote && remote) continue;
      try {
        const result = await provider.extract(input, options);
        if (i > 0) this.logger.warn(`[process] answered by ${provider.name}`);
        return result;
      } catch (err) {
        if (!(err instanceof AiProviderError)) {
          last = new AiProviderError('upstream', 'unexpected');
          this.logger.warn(`[process] ${provider.name} failed unexpectedly → next`);
          continue;
        }
        if (err.kind === 'aborted' || err.kind === 'blocked') throw err;
        if (options.signal?.aborted) throw new AiProviderError('aborted', 'Client disconnected');
        last = err;
        if (err.kind === 'timeout') skipRemote = true;
        if (i < this.providers.length - 1) {
          this.logger.warn(
            `[process] ${provider.name} failed (${err.kind}): ${err.message} → next`,
          );
        }
      }
    }
    throw last ?? new AiProviderError('upstream', 'no provider answered');
  }
}
