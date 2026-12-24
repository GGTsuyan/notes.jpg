/**
 * Keeps each outside model just under its free limit of requests per minute (D109), so that busy
 * times use every model's own allowance instead of running into refusals.
 */
const WINDOW_MS = 60_000;
/** Longest wait inside a read for a model's next free request. */
export const PACE_WAIT_MS = 45_000;

export class ModelPace {
  private sent: number[] = [];
  private restsUntil = -Infinity;

  constructor(
    readonly perMinute: number,
    private readonly clock: () => number = () => performance.now(),
  ) {}

  private recent(): number[] {
    const now = this.clock();
    return (this.sent = this.sent.filter((at) => now - at < WINDOW_MS));
  }

  /** The service said that its limit is reached: not asked again for this long. */
  rest(ms: number): void {
    this.restsUntil = Math.max(this.restsUntil, this.clock() + ms);
  }

  get resting(): boolean {
    return this.clock() < this.restsUntil;
  }

  /** Requests that can be sent right now. */
  room(): number {
    return this.resting ? 0 : Math.max(0, this.perMinute - this.recent().length);
  }

  /** Counts one request; false (and nothing counted) when the minute is full. */
  take(): boolean {
    if (this.room() === 0) return false;
    this.sent.push(this.clock());
    return true;
  }

  /** Milliseconds until each request sent in the last minute stops counting. */
  openings(): number[] {
    const now = this.clock();
    return this.recent().map((at) => at + WINDOW_MS - now);
  }
}

/** Several models as one: a read needs one of them. */
export class PaceGroup {
  constructor(private readonly paces: readonly ModelPace[]) {}

  /** Models that can be used at all. None = pacing has nothing to say, the next readers have. */
  private usable(): ModelPace[] {
    return this.paces.filter((p) => !p.resting);
  }

  room(): number {
    const usable = this.usable();
    return usable.length === 0 ? Infinity : usable.reduce((n, p) => n + p.room(), 0);
  }

  /** Milliseconds until the nth further read can start. */
  opensInMs(nth: number): number {
    const usable = this.usable();
    const room = this.room();
    if (nth <= room) return 0;
    const openings = usable.flatMap((p) => p.openings()).sort((a, b) => a - b);
    const perMinute = room + openings.length;
    if (perMinute === 0) return 0;
    const index = nth - room - 1;
    // What can still be sent now opens again a minute later.
    const first = openings[index % perMinute] ?? WINDOW_MS;
    return first + Math.floor(index / perMinute) * WINDOW_MS;
  }
}
