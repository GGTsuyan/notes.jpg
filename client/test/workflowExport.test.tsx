import { describe, expect, it } from 'vitest';
import { exportBaseName, openedBaseName } from '../src/lib/exportFiles';
import { RENAME_STEPS, renameIntro } from '../src/lib/renameHelp';
import { summarizeAdded, validateFiles } from '../src/lib/validation';
import { makeFile } from './helpers';

const origin = (filename: string) => ({ filename, titleSlug: 'biology-notes' });

describe('export names (-vN)', () => {
  it('ignores the browser’s copy suffix and endings kept by a rename', () => {
    expect(openedBaseName('biology-notes-v2 (1).jpg')).toBe('biology-notes-v2');
    expect(openedBaseName('biology-notes copy 2.jpg')).toBe('biology-notes');
    expect(openedBaseName('biology-notes.html.jpg')).toBe('biology-notes');
    expect(openedBaseName('ch.3 notes.pdf')).toBe('ch.3 notes');
    expect(exportBaseName('Biology Notes', origin('biology-notes-v2 (1).jpg'))).toBe(
      'biology-notes-v3',
    );
    expect(exportBaseName('Biology Notes', origin('biology-notes (3).jpg'))).toBe(
      'biology-notes-v2',
    );
    expect(exportBaseName('Biology Notes', origin('Biology-Notes-V4.html.jpg'))).toBe(
      'biology-notes-v5',
    );
    expect(exportBaseName('Biology Notes', origin('biology-notes-v2.zip'))).toBe(
      'biology-notes-v3',
    );
  });
});

describe('rename steps', () => {
  it('gives short numbered steps for every system, naming the file', () => {
    for (const guide of Object.values(RENAME_STEPS)) {
      const steps = guide.steps('biology-notes');
      expect(steps.length).toBeGreaterThanOrEqual(3);
      expect(steps.join(' ')).toMatch(/biology-notes/);
    }
    expect(renameIntro(RENAME_STEPS.ios, 'biology-notes')).toContain('biology-notes.html.jpg');
  });
});

describe('add-file feedback', () => {
  const limits = { maxFiles: 3, maxFileBytes: 10 * 1024 * 1024 };

  it('groups several duplicates and counts what was skipped or refused', () => {
    const a = makeFile('a.jpg', 'image/jpeg', 100);
    const b = makeFile('b.jpg', 'image/jpeg', 200);
    const result = validateFiles(
      [a, b, makeFile('c.jpg', 'image/jpeg', 300), makeFile('d.gif', 'image/gif')],
      [a, b],
      limits,
    );
    expect(result.accepted.map((f) => f.file.name)).toEqual(['c.jpg']);
    expect(result.duplicates).toEqual(['a.jpg', 'b.jpg']);
    expect(result.rejected).toBe(1);
    expect(result.errors).toContain(
      '2 files are already added, so they were skipped: a.jpg, b.jpg.',
    );
    expect(summarizeAdded(result)).toBe(
      'Added 1 file · 2 files already added, skipped · 1 file couldn’t be added',
    );
  });

  it('says when nothing was added', () => {
    const a = makeFile('a.jpg', 'image/jpeg', 100);
    expect(summarizeAdded(validateFiles([a], [a], limits))).toBe(
      'No files added · 1 file already added, skipped',
    );
    expect(summarizeAdded(validateFiles([], [], limits))).toBe('');
  });
});
