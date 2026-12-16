/**
 * URL/file-name friendly slug: "Biology — Cells 101!" → "biology-cells-101".
 * Shared by the client (file name preview, original images) and the server (export
 * `Content-Disposition`) so both always agree on the downloaded file name.
 * Output is ASCII `[a-z0-9-]`, at most 60 characters, never empty (`fallback`).
 */
export function slugify(input: string, fallback = 'notes'): string {
  const slug = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return slug || fallback;
}
