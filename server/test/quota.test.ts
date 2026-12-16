import { describe, expect, it } from 'vitest';
import { DailyQuota } from '../src/quota.js';

describe('DailyQuota', () => {
  it('counts down and resets at UTC midnight', () => {
    let now = new Date('2026-12-15T23:59:00Z');
    const quota = new DailyQuota(2, () => now);
    expect(quota.remaining()).toBe(2);
    expect(quota.tryConsume()).toBe(true);
    expect(quota.tryConsume()).toBe(true);
    expect(quota.tryConsume()).toBe(false);
    expect(quota.remaining()).toBe(0);
    now = new Date('2026-12-16T00:00:01Z');
    expect(quota.remaining()).toBe(2);
    expect(quota.tryConsume()).toBe(true);
  });
});
