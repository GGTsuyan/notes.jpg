import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Stub object URLs: jsdom has none, and Vitest's polyfill can't read jsdom File bytes.
let urlCounter = 0;
URL.createObjectURL = vi.fn(() => `blob:test/${++urlCounter}`);
URL.revokeObjectURL = vi.fn();

afterEach(() => {
  cleanup();
  localStorage.clear();
});
