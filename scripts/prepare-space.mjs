#!/usr/bin/env node
// Assembles a clean folder you can `git push` to a Hugging Face Docker Space.
//   node scripts/prepare-space.mjs [outDir]      (default: .space-out, ignored by git)
// Contains: Dockerfile + sources needed to build it + the Space README.md (front-matter).
// Never contains: .env*, node_modules, dist, tests, e2e, docs/samples, screenshots.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = path.resolve(process.argv[2] ?? path.join(root, '.space-out'));
if (out === root || root.startsWith(out + path.sep)) {
  console.error('Refusing to use the repo (or a parent of it) as the output folder.');
  process.exit(2);
}

const EXCLUDED_NAMES = new Set([
  'node_modules',
  'dist',
  'coverage',
  'test-results',
  '.git',
  '.vite',
]);
const excluded = (name) =>
  EXCLUDED_NAMES.has(name) ||
  name.startsWith('.env') ||
  name.endsWith('.log') ||
  name.endsWith('.tsbuildinfo');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const files = [
  'Dockerfile',
  '.dockerignore',
  'package.json',
  'package-lock.json',
  'tsconfig.base.json',
];
for (const f of files) cpSync(path.join(root, f), path.join(out, f));
for (const dir of ['shared', 'server', 'client']) {
  cpSync(path.join(root, dir), path.join(out, dir), {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(path.join(root, dir), src);
      const parts = rel.split(path.sep);
      if (parts.some(excluded)) return false;
      // Tests are not needed to build or run the image.
      return !(
        parts[0] === 'test' ||
        (dir === 'server' &&
          parts[0] === 'scripts' &&
          parts[1] &&
          !['copy-assets.js'].includes(parts[1]))
      );
    },
  });
}
// The Space README (with the YAML front-matter) replaces the project README.
cpSync(path.join(root, 'deploy', 'huggingface', 'README.md'), path.join(out, 'README.md'));

// Safety checks: no env files anywhere, no key-looking strings.
const problems = [];
const SECRET = /AIza[0-9A-Za-z_-]{30,}|AQ\.[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{30,}/;
let count = 0;
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (name.startsWith('.env') || name === 'node_modules')
      problems.push(`forbidden: ${path.relative(out, p)}`);
    if (statSync(p).isDirectory()) walk(p);
    else {
      count++;
      if (
        statSync(p).size < 2_000_000 &&
        /\.(ts|tsx|js|mjs|json|md|css|html|yml|svg)$|Dockerfile/.test(name) &&
        SECRET.test(readFileSync(p, 'utf8'))
      )
        problems.push(`secret-like text: ${path.relative(out, p)}`);
    }
  }
})(out);
if (!existsSync(path.join(out, 'server', 'assets', 'fonts')))
  problems.push('server/assets/fonts missing');
if (problems.length) {
  console.error('prepare-space FAILED:\n  ' + problems.join('\n  '));
  rmSync(out, { recursive: true, force: true });
  process.exit(1);
}
console.log(`Space folder ready: ${out} (${count} files)`);
console.log(
  'Next: cd into it, git init, add the Space remote, commit, push (see docs/DEPLOY-HUGGINGFACE.md).',
);
