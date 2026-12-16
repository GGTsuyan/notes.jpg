/**
 * Proves the built client (client/dist) carries no secret: no Gemini/Google API key, no
 * server env variable names, no value of GEMINI_API_KEY from the environment or a repo .env.
 * Usage: npm run build && npm run check:bundle   (exit 1 on a finding)
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = path.join(root, 'client', 'dist');
if (!existsSync(dist)) {
  console.error('client/dist not found — run `npm run build` first');
  process.exit(2);
}

const secrets = new Set();
if (process.env.GEMINI_API_KEY?.trim()) secrets.add(process.env.GEMINI_API_KEY.trim());
for (const envFile of ['.env.local', '.env'].flatMap((n) => [
  path.join(root, n),
  path.join(root, 'server', n),
])) {
  if (!existsSync(envFile)) continue;
  const m = /^GEMINI_API_KEY=(.+)$/m.exec(readFileSync(envFile, 'utf8'));
  if (m?.[1]?.trim()) secrets.add(m[1].trim().replace(/^["']|["']$/g, ''));
}

const PATTERNS = [
  ['Google API key', /AIza[0-9A-Za-z_-]{30,}/],
  ['GEMINI_API_KEY name', /GEMINI_API_KEY/],
  ['server env access', /process\.env\.(GEMINI|AI_|RATE_LIMIT|DAILY_QUOTA|TRUST_PROXY)/],
  ['@google/genai SDK', /@google\/genai|generativelanguage\.googleapis\.com/],
];

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(dist);

const findings = [];
for (const file of files) {
  // Source maps contain library sources (React's `process.env.NODE_ENV` etc.): they are checked
  // for secrets, but the name patterns only apply to what browsers execute.
  const text = readFileSync(file, 'latin1');
  const rel = path.relative(root, file);
  for (const secret of secrets) if (text.includes(secret)) findings.push(`${rel}: API key value`);
  if (file.endsWith('.map')) continue;
  for (const [label, re] of PATTERNS) if (re.test(text)) findings.push(`${rel}: ${label}`);
}

if (findings.length) {
  console.error(
    `Secrets/server-only strings found in the client bundle:\n  ${findings.join('\n  ')}`,
  );
  process.exit(1);
}
console.log(
  `check:bundle OK — ${files.length} files in client/dist, no API key, no GEMINI_API_KEY, no server env` +
    (secrets.size ? ` (also checked the configured key value)` : ''),
);
