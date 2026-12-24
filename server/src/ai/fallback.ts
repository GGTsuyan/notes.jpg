import {
  AiProviderError,
  type AiProvider,
  type ExtractOptions,
  type ExtractionInput,
} from './provider.js';

export interface FallbackLogger {
  warn(message: string): void;
}

export interface ChainLink {
  provider: AiProvider;
  /** Calls a service over the network (skipped after a timeout). */
  remote: boolean;
  /** Links with the same family share a vendor's recitation check (skipped after a recitation stop). */
  family?: string;
  /** Asked right before its turn: the reason to go straight to the next link, or null (D109). */
  skip?: () => AiProviderError | null;
}

/**
 * Tries providers in order and returns the first answer. Same output shape as any provider, so the
 * result still goes through normalize + StudyData validation.
 *
 * - `aborted` (client left) and `blocked` (safety) stop the chain.
 * - `timeout` skips the remaining providers marked `remote` and goes to the first local one, so
 *   the request does not stack several long waits.
 * - `recitation` (the output matched published text) skips the remaining providers of the same
 *   `family`, which apply the same check, and goes on to the next different reader (D96). If nobody
 *   answers after that, this is the failure reported, not the last reader's own.
 * - Once `remoteBudgetMs` has passed, no further `remote` provider is started (D98): one that is
 *   already running keeps its own timeout, so the whole wait stays bounded.
 * - A link that asks to be skipped (its free minute is full) is passed over without a call.
 * - Every other failure moves on to the next provider.
 */
export class FallbackProvider implements AiProvider {
  readonly name: string;

  constructor(
    private readonly providers: readonly ChainLink[],
    private readonly logger: FallbackLogger = console,
    private readonly remoteBudgetMs = Infinity,
    private readonly clock: () => number = () => performance.now(),
  ) {
    if (providers.length === 0) throw new Error('FallbackProvider needs at least one provider');
    this.name = providers.map((p) => p.provider.name).join('>');
  }

  async extract(input: ExtractionInput, options: ExtractOptions = {}): Promise<unknown> {
    const started = this.clock();
    let skipRemote = false;
    let last: AiProviderError | undefined;
    let recitation: AiProviderError | undefined;
    const recitedFamilies = new Set<string>();
    for (const [i, { provider, remote, family, skip }] of this.providers.entries()) {
      if (remote && i > 0 && this.clock() - started >= this.remoteBudgetMs) skipRemote = true;
      if (skipRemote && remote) continue;
      if (family !== undefined && recitedFamilies.has(family)) continue;
      const passed = skip?.();
      if (passed) {
        last ??= passed;
        continue;
      }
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
        if (err.kind === 'recitation') {
          recitation ??= err;
          if (family !== undefined) recitedFamilies.add(family);
        }
        if (i < this.providers.length - 1) {
          this.logger.warn(
            `[process] ${provider.name} failed (${err.kind}): ${err.message} → next`,
          );
        }
      }
    }
    if (recitation && last !== recitation) {
      this.logger.warn(`[process] last reader failed (${last?.kind}): ${last?.message}`);
    }
    throw recitation ?? last ?? new AiProviderError('upstream', 'no provider answered');
  }
}
