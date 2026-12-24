import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { KEEP_PLACE_MS, TURN_MS, WaitingLine, type LineOptions } from '../src/queue.js';
import { makePng } from './fixtures.js';
import { aiAnswer, FakeProvider, silentLogger, testConfig } from './helpers.js';

const MB = 1024 * 1024;

function setup(options: Partial<LineOptions> = {}) {
  let now = 0;
  const line = new WaitingLine({
    slots: 1,
    maxBytes: 100 * MB,
    maxWaiting: 200,
    clock: () => now,
    ...options,
  });
  const join = (bytes = MB, network = 'n') => line.join(network, bytes)!.id;
  /** Lets time pass while these people keep asking, as the app does. */
  const pass = (ms: number, ...asking: string[]) => {
    for (let left = ms; left > 0; left -= 2_000) {
      now += Math.min(2_000, left);
      for (const id of asking) line.ask(id);
    }
  };
  return { line, join, pass };
}

describe('WaitingLine', () => {
  it('calls people in the order they came, and tells the others where they are', () => {
    const { line, join } = setup();
    const [a, b, c] = [join(), join(), join()];
    expect(line.ask(a)).toEqual({ state: 'ready' });
    expect(line.ask(b)).toMatchObject({ state: 'waiting', position: 1 });
    expect(line.ask(c)).toMatchObject({ state: 'waiting', position: 2 });
    const visit = line.enter(a, MB)!;
    expect(line.ask(a)).toEqual({ state: 'reading' });
    expect(line.ask(b)).toMatchObject({ position: 1 });
    visit.done(true);
    visit.done(true); // twice is harmless
    expect(line.ask(c)).toMatchObject({ position: 1 });
    expect(line.ask(b)).toEqual({ state: 'ready' });
    expect(line.active).toBe(0);
  });

  it('gives an unused turn to the next person; a sleeping phone keeps its place', () => {
    const { line, join, pass } = setup();
    const a = join();
    const b = join();
    pass(TURN_MS, b); // a's phone sleeps
    expect(line.ask(b)).toEqual({ state: 'ready' });
    const visit = line.enter(b, MB)!;
    // Back within two minutes: still first.
    const c = join();
    expect(line.ask(a)).toMatchObject({ state: 'waiting', position: 1 });
    expect(line.ask(c)).toMatchObject({ position: 2 });
    visit.done(true);
    expect(line.ask(a)).toEqual({ state: 'ready' });
  });

  it('does not count or call people who are asleep, and forgets them after two minutes', () => {
    const { line, join, pass } = setup();
    const visit = line.enter(join(), MB)!;
    const a = join();
    const b = join();
    pass(10_000, b);
    expect(line.ask(b)).toMatchObject({ position: 1 });
    visit.done(true);
    expect(line.ask(b)).toEqual({ state: 'ready' });
    pass(KEEP_PLACE_MS);
    expect(line.ask(a)).toBeNull();
  });

  it('a place that lets two turns pass while asking has to join again', () => {
    const { line, join, pass } = setup();
    const a = join();
    pass(2 * TURN_MS + 2_000, a);
    expect(line.ask(a)).toBeNull();
    expect(line.waiting).toBe(0);
  });

  it('leaving moves the others up', () => {
    const { line, join } = setup();
    const [a, b, c] = [join(), join(), join()];
    line.leave(b);
    expect(line.ask(c)).toMatchObject({ position: 1 });
    line.leave(a);
    expect(line.ask(c)).toEqual({ state: 'ready' });
  });

  it('is full at its limit, and one network can’t fill it alone', () => {
    const { line, join } = setup({ maxWaiting: 3, maxPerNetwork: 2 });
    join();
    join();
    expect(line.join('n', MB)).toBeNull();
    expect(line.join('other', MB)).not.toBeNull();
    expect(line.join('third', MB)).toBeNull();
  });

  it('keeps the declared size of everything in progress under the cap', () => {
    const { line, join } = setup({ slots: 6 });
    const a = line.enter(join(50 * MB), 50 * MB)!;
    const b = line.enter(join(40 * MB), 40 * MB)!;
    const c = join(20 * MB);
    expect(line.ask(c)).toMatchObject({ state: 'waiting' });
    b.done(true);
    expect(line.ask(c)).toEqual({ state: 'ready' });
    // Larger than announced: not let in when it doesn't fit.
    expect(line.enter(c, 60 * MB)).toBeNull();
    expect(line.enter(c, 20 * MB)).not.toBeNull();
    a.done(true);
  });

  it('one upload above the cap still gets in alone', () => {
    const { line, join } = setup({ slots: 6, maxBytes: 10 * MB });
    expect(line.enter(join(50 * MB), 50 * MB)).not.toBeNull();
  });

  it('an older tab without a place gets a free slot, but not past the line', () => {
    const { line, join } = setup();
    const visit = line.enter(undefined, MB)!;
    expect(visit).not.toBeNull();
    const a = join();
    expect(line.enter(undefined, MB)).toBeNull();
    visit.done(true);
    expect(line.enter(undefined, MB)).toBeNull(); // it is a's turn now
    expect(line.enter(a, MB)).not.toBeNull();
  });

  it('lets nobody in while the built-in reader works, then one at a time until it isn’t needed', () => {
    const { line, join } = setup({ slots: 6 });
    const first = line.enter(join(), MB)!;
    first.builtIn(0);
    const a = join();
    const b = join();
    expect(line.ask(a)).toMatchObject({ state: 'waiting', position: 1 });
    first.done(true);
    expect(line.ask(a)).toEqual({ state: 'ready' });
    expect(line.ask(b)).toMatchObject({ state: 'waiting' });
    const second = line.enter(a, MB)!;
    second.started();
    expect(line.ask(b)).toMatchObject({ state: 'waiting' });
    second.done(true); // an outside reader answered: back to normal
    const c = join();
    expect(line.ask(b)).toEqual({ state: 'ready' });
    expect(line.ask(c)).toEqual({ state: 'ready' });
  });

  it('says how many uploads are before one that waits for the built-in reader', () => {
    const { line, join } = setup({ slots: 6 });
    const [a, b] = [join(), join()];
    line.enter(a, MB)!.builtIn(0);
    line.enter(b, MB)!.builtIn(1);
    expect(line.ask(a)).toEqual({ state: 'reading', ahead: 0, waitSeconds: 0 });
    expect(line.ask(b)).toEqual({ state: 'reading', ahead: 1, waitSeconds: 45 });
  });

  it('waits for room at the outside readers, counting uploads that have not asked yet', () => {
    let room = 2;
    const { line, join } = setup({ slots: 6, room: () => room, opensInMs: () => 30_000 });
    const [a, b, c] = [join(), join(), join()];
    expect(line.ask(b)).toEqual({ state: 'ready' });
    expect(line.ask(c)).toEqual({ state: 'waiting', position: 1, waitSeconds: 30 });
    line.enter(a, MB)!.started();
    room = 1; // a's request was counted
    expect(line.ask(c)).toMatchObject({ state: 'waiting' });
    room = 2;
    expect(line.ask(c)).toEqual({ state: 'ready' });
  });

  it('estimates from how long recent reads really took', () => {
    const { line, join, pass } = setup();
    const visit = line.enter(join(), MB)!;
    pass(20_000);
    visit.done(true);
    line.enter(join(), MB);
    const a = join();
    const b = join();
    expect(line.ask(a)).toMatchObject({ waitSeconds: 20 });
    expect(line.ask(b)).toMatchObject({ waitSeconds: 40 });
  });
});

describe('the line over HTTP', () => {
  let png: Buffer;
  beforeAll(async () => {
    png = await makePng(50, 50);
  });

  function app(env: Record<string, string> = {}, wait?: () => Promise<void>) {
    return createApp({
      config: testConfig(env),
      logger: silentLogger,
      clientDist: null,
      aiProvider: new FakeProvider(async (input) => {
        await wait?.();
        return aiAnswer(input.pages.length);
      }),
    });
  }
  const upload = (a: ReturnType<typeof app>, place?: string) => {
    const req = request(a).post('/api/process').attach('files', png, 'p.png');
    return (place ? req.set('X-Queue-Place', place) : req).then((r) => r);
  };

  it('take a place, wait, send the pages on the turn', async () => {
    let finish!: () => void;
    const blocked = new Promise<void>((r) => (finish = r));
    const a = app({ AI_CONCURRENCY: '1' }, () => blocked);
    const first = await request(a).post('/api/queue').send({ bytes: 1000 });
    expect(first.body).toEqual({ id: expect.any(String), state: 'ready' });
    expect(first.headers['cache-control']).toBe('no-store');
    const reading = upload(a, first.body.id as string);
    await new Promise((r) => setTimeout(r, 150));

    const second = await request(a).post('/api/queue').send({ bytes: 1000 });
    expect(second.body).toMatchObject({ state: 'waiting', position: 1 });
    // Without a place, or before the turn: busy, before the pages are read.
    expect((await upload(a)).body.error.code).toBe('SERVER_BUSY');
    expect((await upload(a, second.body.id as string)).status).toBe(503);

    finish();
    expect((await reading).status).toBe(200);
    const url = `/api/queue/${second.body.id as string}`;
    expect((await request(a).get(url)).body).toMatchObject({ state: 'ready' });
    expect((await upload(a, second.body.id as string)).status).toBe(200);
    expect((await request(a).get(url)).body.error.code).toBe('PLACE_GONE');
  });

  it('after a restart the place is unknown, and the upload still works', async () => {
    const a = app();
    expect((await request(a).get('/api/queue/from-before')).status).toBe(404);
    expect((await upload(a, 'from-before')).status).toBe(200);
  });

  it('a full line says so; leaving makes room', async () => {
    const a = app({ AI_CONCURRENCY: '1', LINE_MAX: '1' });
    const join = () => request(a).post('/api/queue').send({ bytes: 1 });
    const one = await join();
    const full = await join();
    expect(full.status).toBe(503);
    expect(full.body.error.code).toBe('LINE_FULL');
    expect((await request(a).delete(`/api/queue/${one.body.id as string}`)).status).toBe(204);
    expect((await join()).status).toBe(200);
  });

  it('a used-up day is said before anybody waits', async () => {
    const a = app({ AI_PER_IP_PER_DAY: '1' });
    expect((await request(a).post('/api/queue').send({ bytes: 1_000 })).status).toBe(200);
    expect((await upload(a)).status).toBe(200);
    const res = await request(a).post('/api/queue').send({});
    expect(res.status).toBe(429);
    expect(res.body.error.message).toMatch(/today/);
  });

  it('someone who closes the connection frees the slot', async () => {
    const a = app({ AI_CONCURRENCY: '1' }, () => new Promise<void>(() => {}));
    const req = request(a).post('/api/process').attach('files', png, 'p.png');
    const gone = req.then(
      () => 'answered',
      () => 'gone',
    );
    await new Promise((r) => setTimeout(r, 200));
    expect((await upload(a)).status).toBe(503);
    req.abort();
    await Promise.race([gone, new Promise((r) => setTimeout(r, 200))]);
    const next = await request(a).post('/api/queue').send({ bytes: 1 });
    expect(next.body.state).toBe('ready');
  });
});
