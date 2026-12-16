import { describe, expect, it } from 'vitest';
import { slugify } from '../src/index.js';

describe('slugify', () => {
  it('makes ASCII file-name slugs', () => {
    expect(slugify('Biology — Cells 101!')).toBe('biology-cells-101');
    expect(slugify('Kasaysayan ng Pilipinas: Ika-19 na Siglo')).toBe(
      'kasaysayan-ng-pilipinas-ika-19-na-siglo',
    );
    expect(slugify('Écoles')).toBe('ecoles');
    expect(slugify('Ñandú & piña')).toBe('nandu-pina');
  });

  it('falls back when nothing usable is left', () => {
    expect(slugify('!!!')).toBe('notes');
    expect(slugify('生物学 🧬')).toBe('notes');
    expect(slugify('', 'study')).toBe('study');
  });

  it('caps the length at 60 without a trailing dash', () => {
    const slug = slugify('a'.repeat(59) + ' bcd');
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith('-')).toBe(false);
    expect(slugify('word '.repeat(40))).toMatch(/^[a-z0-9-]{1,60}$/);
  });
});
