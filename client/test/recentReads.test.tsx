import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StudyData } from '@notes-jpg/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findRecentRead,
  MAX_RECENT_READS,
  readKey,
  RECENT_READ_MS,
  RECENT_READS_KEY,
  rememberRead,
} from '../src/lib/recentReads';
import { sampleStudyData } from './fixtures/studyData';
import { jsonResponse, makeFile, makeItem, renderApp } from './helpers';

const clean: StudyData = {
  ...sampleStudyData,
  warnings: [],
  pages: sampleStudyData.pages.map((p) => ({ ...p, confidence: 'high' as const })),
};
const jpg = (name: string, date = 1) => makeFile(name, 'image/jpeg', 1024, date);

afterEach(() => vi.restoreAllMocks());

describe('recent reads', () => {
  it('knows the same files in the same order, by their whole content', async () => {
    const key = await readKey([jpg('a.jpg'), jpg('b.jpg')]);
    expect(key).not.toBeNull();
    expect(await readKey([jpg('a.jpg'), jpg('b.jpg')])).toBe(key);
    expect(await readKey([jpg('b.jpg'), jpg('a.jpg')])).not.toBe(key);
    expect(await readKey([jpg('a.jpg', 2), jpg('b.jpg')])).not.toBe(key);
    // Same size, same first and last bytes, different in the middle.
    const long = (c: string) =>
      new File(['x'.repeat(100_000), c, 'x'.repeat(100_000)], 'n.pdf', { type: 'application/pdf' });
    expect(await readKey([long('1')])).not.toBe(await readKey([long('2')]));
  });

  it('gives the result back as a new set, for one hour', () => {
    rememberRead('k', clean, 1_000);
    const again = findRecentRead('k', 5_000)!;
    expect(again.flashcards).toEqual(clean.flashcards);
    expect(again.createdAt).toBe(new Date(5_000).toISOString());
    expect(findRecentRead('other', 5_000)).toBeNull();
    expect(findRecentRead(null, 5_000)).toBeNull();
    expect(findRecentRead('k', 1_000 + RECENT_READ_MS)).toBeNull();
  });

  it('does not keep reads that are worth another try', () => {
    rememberRead('k', {
      ...clean,
      warnings: [{ id: 'w1', code: 'other', message: 'Made by a simpler backup reader' }],
    } as unknown as StudyData);
    rememberRead('k', { ...clean, pages: clean.pages.map((p) => ({ ...p, confidence: 'low' })) });
    expect(findRecentRead('k')).toBeNull();
  });

  it('keeps only the newest few and survives broken or full storage', () => {
    for (let i = 0; i <= MAX_RECENT_READS; i++) rememberRead(`k${i}`, clean);
    expect(findRecentRead('k0')).toBeNull();
    expect(findRecentRead('k1')).not.toBeNull();
    sessionStorage.setItem(RECENT_READS_KEY, '{broken');
    expect(findRecentRead('k1')).toBeNull();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(() => rememberRead('k', clean)).not.toThrow();
  });

  it('uploading the same page again uses no second read', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse(200, { data: clean }),
    );
    const read = async (name: string) => {
      const view = renderApp('/preview', { initialState: { files: [makeItem(name)] }, fetchImpl });
      await userEvent.setup().click(screen.getByRole('button', { name: 'Process notes' }));
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
      view.unmount();
    };
    await read('a.jpg');
    await read('a.jpg');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await read('b.jpg');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
