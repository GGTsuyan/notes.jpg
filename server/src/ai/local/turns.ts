/**
 * First come, first served, one at a time. Used by the built-in reader (D100): two reading engines
 * may not fit in a small server's memory.
 */
interface Waiting {
  start(): void;
  moved(ahead: number): void;
}

export class Turns {
  private busy = false;
  private readonly waiting: Waiting[] = [];

  /**
   * Resolves with a function that ends the turn. `onAhead` hears how many are before this one,
   * now and whenever that changes; 0 = its turn. Rejects when the signal aborts first.
   */
  take(signal?: AbortSignal, onAhead: (ahead: number) => void = () => {}): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(signal.reason as Error);
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      const next = this.waiting.shift();
      if (next) next.start();
      else this.busy = false;
      this.tellAll();
    };
    if (!this.busy) {
      this.busy = true;
      onAhead(0);
      return Promise.resolve(end);
    }
    return new Promise((resolve, reject) => {
      const entry: Waiting = {
        start: () => {
          signal?.removeEventListener('abort', onAbort);
          onAhead(0);
          resolve(end);
        },
        moved: onAhead,
      };
      const onAbort = () => {
        this.waiting.splice(this.waiting.indexOf(entry), 1);
        this.tellAll();
        reject(signal!.reason as Error);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiting.push(entry);
      onAhead(this.waiting.length);
    });
  }

  private tellAll(): void {
    this.waiting.forEach((w, i) => w.moved(i + 1));
  }
}
