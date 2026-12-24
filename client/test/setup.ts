import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { setShrinkRunnerForTests } from '../src/lib/shrink';
import { lineConfig } from '../src/lib/line';
import { wakeConfig } from '../src/lib/wake';

// No real waiting in tests: a failing request fails at once (wake.test.ts passes its own delays).
wakeConfig.delaysMs = [];
wakeConfig.warmup = false;
// The waiting line is asked quickly, and a busy server is reported at once (line.test.tsx waits).
Object.assign(lineConfig, { askEveryMs: 20, watchEveryMs: 20, busyGiveUpMs: 0, busyMinMs: 1 });

// jsdom can't decode images: send originals (shrink.test.ts installs its own runners).
setShrinkRunnerForTests(null);

// Stub object URLs: jsdom has none, and Vitest's polyfill can't read jsdom File bytes.
let urlCounter = 0;
URL.createObjectURL = vi.fn(() => `blob:test/${++urlCounter}`);
URL.revokeObjectURL = vi.fn();

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});
