// Copies non-TypeScript runtime assets from src/ to dist/ after `tsc` (the HTML export
// template is read from disk at runtime, next to the compiled module).
import { cpSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ASSET_DIRS = ['exports/html-template'];

for (const dir of ASSET_DIRS) {
  const from = fileURLToPath(new URL(`../src/${dir}/`, import.meta.url));
  const to = fileURLToPath(new URL(`../dist/${dir}/`, import.meta.url));
  if (!existsSync(from)) throw new Error(`Missing asset directory: ${from}`);
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
  console.info(`copied ${dir} → dist/${dir}`);
}
