import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { setShrinkRunnerForTests } from '../src/lib/shrink';
import { wakeConfig } from '../src/lib/wake';

// No real waiting in tests: a failing request fails at once (wake.test.ts passes its own delays).
wakeConfig.delaysMs = [];
wakeConfig.warmup = false;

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
