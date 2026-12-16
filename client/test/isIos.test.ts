import { describe, expect, it } from 'vitest';
import { detectPlatform, isIosDevice } from '../src/lib/download';

describe('isIosDevice', () => {
  it('detects iPhone, iPad (as a touch Mac) and not desktops', () => {
    expect(
      isIosDevice({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
        maxTouchPoints: 5,
      }),
    ).toBe(true);
    expect(
      isIosDevice({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        maxTouchPoints: 5,
      }),
    ).toBe(true);
    expect(
      isIosDevice({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        maxTouchPoints: 0,
      }),
    ).toBe(false);
    expect(
      isIosDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 0 }),
    ).toBe(false);
  });
});

describe('detectPlatform', () => {
  const at = (userAgent: string, maxTouchPoints = 0) =>
    detectPlatform({ userAgent, maxTouchPoints });
  it('tells iPhone/iPad, Android, Windows, Mac and others apart', () => {
    expect(at('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe('ios');
    expect(at('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('ios');
    expect(at('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile', 5)).toBe('android');
    expect(at('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
    expect(at('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('mac');
    expect(at('Mozilla/5.0 (X11; Linux x86_64)')).toBe('other');
  });
});
