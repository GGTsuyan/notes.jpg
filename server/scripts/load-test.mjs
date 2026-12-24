/**
 * Load test of the built server with a simulated Google (never the real one, never the live site):
 *   npm run build && node server/scripts/load-test.mjs --people 40 [--readers ok|down] [--exports 5]
 *     [--cpu 0.1] [--memory 512] [--photo page.jpg] [--pdf notes.pdf] [--per-minute 15] [--port 4400]
 * Everybody presses the button within two seconds and behaves like the app: takes a place, asks every
 * two seconds, sends the pages on the turn, joins again when needed. The memory and CPU limits need
 * Linux with cgroup v1 and root; without them the server runs unlimited and that is printed.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';

const { values: o } = parseArgs({
  options: {
    people: { type: 'string', default: '20' },
    readers: { type: 'string', default: 'ok' },
    exports: { type: 'string', default: '0' },
    cpu: { type: 'string', default: '0' },
    memory: { type: 'string', default: '512' },
    photo: { type: 'string' },
    pdf: { type: 'string' },
    'per-minute': { type: 'string', default: '15' },
    port: { type: 'string', default: '4400' },
    'give-up': { type: 'string', default: '600' },
  },
});
const people = Number(o.people);
const port = Number(o.port);
const base = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = fileURLToPath(new URL('../../', import.meta.url));

// --- Simulated Google: 4 to 10 s per answer, and a hard limit per model and minute. ---
const sent = {};
const google = { answered: 0, refused: 0 };
const answer = JSON.stringify({
  title: 'Cells',
  subject: 'Biology',
  language: ['en'],
  pages: [
    { pageNumber: 1, extractedText: 'Cell: basic unit.', confidence: 'high', unclearSegments: [] },
  ],
  warnings: [],
  topics: [{ key: 't1', title: 'Cells', summary: 'Cells.', keyPoints: ['Cell: basic unit'] }],
  definitions: [{ term: 'Cell', definition: 'Basic unit', topicKey: 't1' }],
  flashcards: [{ front: 'What is a cell?', back: 'The basic unit', topicKey: 't1' }],
  quiz: [],
  mindMap: [{ key: 'm1', label: 'Cells', parentKey: null }],
});
const fake = http.createServer((req, res) => {
  const model = /models\/([^:]+)/.exec(req.url)?.[1] ?? '?';
  req.resume();
  req.on('end', () => {
    const reply = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (o.readers === 'down') return reply(500, { error: { code: 500, message: 'down' } });
    const now = Date.now();
    const recent = (sent[model] = (sent[model] ?? []).filter((t) => now - t < 60_000));
    if (recent.length >= Number(o['per-minute'])) {
      google.refused += 1;
      return reply(429, {
        error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Please retry in 20s.' },
      });
    }
    recent.push(now);
    setTimeout(
      () => {
        google.answered += 1;
        reply(200, {
          candidates: [{ content: { parts: [{ text: answer }] }, finishReason: 'STOP' }],
        });
      },
      4_000 + Math.random() * 6_000,
    );
  });
});
await new Promise((r) => fake.listen(port + 1, '127.0.0.1', r));

// --- The built server, in its own memory and CPU limits. ---
const cgroups = [];
function limit(kind, file, value) {
  const dir = `/sys/fs/cgroup/${kind}/notesjpg-${port}`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), String(value));
    cgroups.push(dir);
    return dir;
  } catch {
    console.info(`(no ${kind} limit on this machine)`);
    return null;
  }
}
const memory = limit('memory', 'memory.limit_in_bytes', Number(o.memory) * 1024 * 1024);
if (Number(o.cpu) > 0) limit('cpu', 'cpu.cfs_quota_us', Math.round(Number(o.cpu) * 100_000));
const enter = cgroups.map((dir) => `echo $$ > ${dir}/cgroup.procs; `).join('');
const log = [];
const server = spawn('sh', ['-c', `${enter}exec "$0" server/dist/index.js`, process.execPath], {
  cwd: root,
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'production',
    PORT: String(port),
    HOST: '127.0.0.1',
    NOTES_JPG_SKIP_ENV_FILES: '1',
    GEMINI_API_KEY: 'load-test-not-a-key',
    GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${port + 1}`,
    TRUST_PROXY: '1',
    MAX_UPLOAD_MB: '50',
    MAX_FILE_MB: '20',
    MAX_FILES: '5',
    DAILY_QUOTA: '800',
    ...Object.fromEntries(
      Object.entries(process.env).filter(([k]) => /^(AI|EXPORT|GEMINI|LINE)_/.test(k)),
    ),
  },
});
let died = null;
server.on('exit', (code, signal) => (died = `${code ?? signal}`));
for (const s of [server.stdout, server.stderr]) s.on('data', (d) => log.push(String(d)));
for (let i = 0; ; i++) {
  if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
  if (i > 600 || died) throw new Error(`server did not start: ${log.join('')}`);
  await sleep(200);
}

// --- People. ---
const page =
  o.photo || o.pdf
    ? fs.readFileSync(o.photo ?? o.pdf)
    : await sharp(
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="2000"><rect width="100%" height="100%" fill="#fbf9f0"/>${['CELL PARTS', 'Nucleus: controls the cell and holds the DNA', 'Ribosome: makes proteins for the cell', 'Vacuole: stores water and food', 'Membrane: controls what enters'].map((t, i) => `<text x="100" y="${200 + i * 120}" font-family="sans-serif" font-size="52">${t}</text>`).join('')}</svg>`,
        ),
      )
        .jpeg({ quality: 85 })
        .toBuffer();
const type = o.pdf ? 'application/pdf' : 'image/jpeg';
const name = o.pdf ? 'notes.pdf' : 'page.jpg';
const giveUp = Number(o['give-up']) * 1000;
const json = (r) => r.json().catch(() => ({}));

async function person(i) {
  // Three people share each address, as on a mobile network.
  const headers = { 'X-Forwarded-For': `10.0.${i >> 8}.${Math.floor(i / 3) % 250}` };
  await sleep(Math.random() * 2_000);
  const t0 = performance.now();
  const seen = { first: null, said: null, waited: 0, total: 0, error: null, notice: false };
  const since = () => Math.round((performance.now() - t0) / 100) / 10;
  try {
    for (;;) {
      if (since() * 1000 > giveUp) throw new Error('gave up waiting');
      let r = await fetch(`${base}/api/queue`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ bytes: page.length + 65_536 }),
      });
      let s = await json(r);
      if (!r.ok) throw new Error(`join ${r.status} ${s.error?.code}`);
      seen.first ??= s.position ?? 0;
      seen.said ??= s.waitSeconds ?? 0;
      while (s.state === 'waiting') {
        await sleep(2_000);
        r = await fetch(`${base}/api/queue/${s.id}`, { headers });
        if (r.status === 404) break;
        s = await json(r);
        if (since() * 1000 > giveUp) throw new Error('gave up in line');
      }
      if (r.status === 404) continue;
      seen.waited = since();
      const form = new FormData();
      form.append('files', new Blob([page], { type }), name);
      r = await fetch(`${base}/api/process`, {
        method: 'POST',
        body: form,
        headers: { ...headers, 'X-Queue-Place': s.id },
      });
      const body = await json(r);
      if (r.status === 503 && body.error?.code === 'SERVER_BUSY') continue;
      if (!r.ok) throw new Error(`process ${r.status} ${body.error?.code}`);
      seen.notice = body.data.warnings.length > 0;
      break;
    }
  } catch (err) {
    seen.error = String(err.message).slice(0, 80) + (err.cause ? ` (${err.cause.code})` : '');
  }
  seen.total = since();
  return seen;
}

async function exporter(i) {
  const data = JSON.parse(
    fs.readFileSync(path.join(root, 'docs/samples/biology-notes.json'), 'utf8'),
  );
  const t0 = performance.now();
  const originals = 3;
  try {
    for (;;) {
      const form = new FormData();
      form.append('data', JSON.stringify(data.data ?? data));
      if (!o.pdf)
        for (let k = 0; k < originals; k++) form.append('originals', new Blob([page]), `${k}.jpg`);
      const r = await fetch(`${base}/api/export/jpg`, {
        method: 'POST',
        body: form,
        headers: { 'X-Forwarded-For': `10.9.0.${i}` },
      });
      if (r.status === 503) {
        await r.arrayBuffer();
        await sleep(5_000);
        continue;
      }
      const size = (await r.arrayBuffer()).byteLength;
      return { ok: r.ok, status: r.status, size, s: (performance.now() - t0) / 1000 };
    }
  } catch (err) {
    return { ok: false, status: String(err.cause?.code ?? err.message) };
  }
}

const started = performance.now();
const slowestHealth = { ms: 0 };
const pulse = setInterval(async () => {
  const t = performance.now();
  await fetch(`${base}/api/health`).then((r) => r.arrayBuffer(), () => undefined);
  slowestHealth.ms = Math.max(slowestHealth.ms, Math.round(performance.now() - t));
}, 1_000);
const [seen, files] = await Promise.all([
  Promise.all(Array.from({ length: people }, (_, i) => person(i))),
  Promise.all(Array.from({ length: Number(o.exports) }, (_, i) => exporter(i))),
]);
clearInterval(pulse);
const totals = seen.map((s) => s.total).sort((a, b) => a - b);
const errors = seen.filter((s) => s.error);
const readFile = (f) => (memory ? Number(fs.readFileSync(path.join(memory, f), 'utf8')) : NaN);
console.info(
  JSON.stringify(
    {
      people,
      readers: o.readers,
      cpu: o.cpu,
      errors: errors.length,
      errorKinds: [...new Set(errors.map((s) => s.error))],
      longestInLine: Math.max(...seen.map((s) => s.waited)),
      medianTotal: totals[Math.floor(totals.length / 2)],
      longestTotal: totals.at(-1),
      firstEstimates: `${Math.max(...seen.map((s) => s.said ?? 0))} s said at most`,
      byBuiltIn: seen.filter((s) => s.notice).length,
      exports: files,
      google,
      peakMB: Math.round(readFile('memory.max_usage_in_bytes') / 1048576),
      // Without the file cache, which the system takes back when needed.
      serverDied: died,
      slowestHealthMs: slowestHealth.ms,
      ranFor: Math.round((performance.now() - started) / 1000),
    },
    null,
    1,
  ),
);
if (log.some((l) => /failed unexpectedly|Unhandled/.test(l))) console.info(log.join('').slice(-1500));
server.kill('SIGTERM');
await Promise.race([new Promise((r) => server.once('exit', r)), sleep(6_000)]);
server.kill('SIGKILL');
fake.close();
fake.closeAllConnections();
await sleep(300);
for (const dir of cgroups) {
  try {
    fs.rmdirSync(dir);
  } catch {
    // Still in use: harmless.
  }
}
process.exit(0);
