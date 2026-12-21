import { describe, expect, it } from 'vitest';
import { createMemoryStore } from '../src/lib/idb';
import {
  fromOriginalsRecord,
  ORIGINALS_KEY,
  parseOriginalsRecord,
  readOriginals,
  toOriginalsRecord,
  writeOriginals,
} from '../src/state/originalsStore';
import { makeFile, makeItem } from './helpers';

describe('originalsStore', () => {
  it('keeps order, roles, names, types, lastModified and pageCount through a record', () => {
    const scan = { ...makeItem('scan.pdf', 'application/pdf'), pageCount: 3 };
    const files = [makeItem('b.jpg'), scan];
    const kept = [makeItem('old-1.png', 'image/png')];
    const record = toOriginalsRecord(files, kept, 'set-1', '2026-12-21T00:00:00.000Z');
    expect(record.items.map((i) => [i.role, i.name, i.type])).toEqual([
      ['upload', 'b.jpg', 'image/jpeg'],
      ['upload', 'scan.pdf', 'application/pdf'],
      ['kept', 'old-1.png', 'image/png'],
    ]);
    // Blobs are stored as they are (IndexedDB clones them natively).
    expect(record.items[0]!.blob).toBe(files[0]!.file);

    const restored = fromOriginalsRecord(record);
    expect(restored.files.map((f) => f.file.name)).toEqual(['b.jpg', 'scan.pdf']);
    expect(restored.files.map((f) => f.kind)).toEqual(['image', 'pdf']);
    expect(restored.files[1]!.pageCount).toBe(3);
    expect(restored.keptOriginals.map((f) => f.file.name)).toEqual(['old-1.png']);
    // Fresh ids and object URLs, never the old ones.
    expect(restored.files[0]!.id).not.toBe(files[0]!.id);
    expect(restored.files[0]!.url).toMatch(/^blob:/);
  });

  it('keeps the place of originals restored from an export, and reads older records', () => {
    const imported = { ...makeItem('page-2.jpg'), imported: { index: 2, total: 3 } };
    const record = toOriginalsRecord([], [imported, makeItem('added.jpg')], 'set-1');
    expect(record.items[0]).toMatchObject({ importedIndex: 2, importedTotal: 3 });
    expect(record.items[1]).not.toHaveProperty('importedIndex');
    const parsed = parseOriginalsRecord(record)!;
    const { keptOriginals } = fromOriginalsRecord(parsed);
    expect(keptOriginals[0]!.imported).toEqual({ index: 2, total: 3 });
    expect(keptOriginals[1]!.imported).toBeUndefined();
    // A record saved before the marker existed still loads, unmarked.
    const { importedIndex: _i, importedTotal: _t, ...legacyEntry } = record.items[0]!;
    const legacy = parseOriginalsRecord({ ...record, items: [legacyEntry] })!;
    expect(legacy.items).toHaveLength(1);
    expect(fromOriginalsRecord(legacy).keptOriginals[0]!.imported).toBeUndefined();
  });

  it('rebuilds a File from a plain Blob (what some browsers hand back)', () => {
    const record = toOriginalsRecord([makeItem('a.jpg')], [], null);
    record.items[0]!.blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    const [item] = fromOriginalsRecord(record).files;
    expect(item!.file).toBeInstanceOf(File);
    expect(item!.file.name).toBe('a.jpg');
    expect(item!.file.lastModified).toBe(1);
  });

  it('ignores anything that is not a record, and entries that are damaged', () => {
    expect(parseOriginalsRecord(undefined)).toBeNull();
    expect(parseOriginalsRecord({ v: 99, items: [] })).toBeNull();
    expect(parseOriginalsRecord({ v: 1, setKey: 5, items: [] })).toBeNull();
    const good = toOriginalsRecord([makeItem('a.jpg')], [], 'k');
    const parsed = parseOriginalsRecord({
      ...good,
      items: [...good.items, { role: 'upload', name: 'x.jpg', type: 'image/jpeg' }],
    });
    expect(parsed!.items).toHaveLength(1);
  });

  it('writes a record and removes the slot when there are no files', async () => {
    const store = createMemoryStore();
    const file = makeFile('a.jpg', 'image/jpeg');
    await writeOriginals(
      store,
      ORIGINALS_KEY,
      toOriginalsRecord([{ ...makeItem('a.jpg'), file }], [], 's'),
    );
    expect((await readOriginals(store, ORIGINALS_KEY))!.items[0]!.blob).toBe(file);
    await writeOriginals(store, ORIGINALS_KEY, toOriginalsRecord([], [], 's'));
    expect(store.data.has(ORIGINALS_KEY)).toBe(false);
  });
});
