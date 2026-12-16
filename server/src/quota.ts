/**
 * Global in-memory daily counter for AI requests (protects the free-tier quota). Resets at UTC
 * midnight. Per-process only: restarts reset it and multiple instances don't share it (Phase 8).
 */
export class DailyQuota {
  private day = '';
  private used = 0;

  constructor(
    readonly limit: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private roll() {
    const today = this.now().toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.used = 0;
    }
  }

  remaining(): number {
    this.roll();
    return Math.max(0, this.limit - this.used);
  }

  /** Uses one request if any are left today. */
  tryConsume(): boolean {
    this.roll();
    if (this.used >= this.limit) return false;
    this.used += 1;
    return true;
  }
}
