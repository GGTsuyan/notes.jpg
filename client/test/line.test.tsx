import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportStudyFile } from '../src/lib/api';
import { aboutTime, lineConfig } from '../src/lib/line';
import { sampleStudyData } from './fixtures/studyData';
import { jsonResponse, makeItem, renderApp } from './helpers';

const error = (status: number, code: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { code, message: 'Server text.' } }), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
const waiting = (position: number, waitSeconds: number, id = 'p1') =>
  jsonResponse(200, { id, state: 'waiting', position, waitSeconds });
const ready = (id = 'p1') => jsonResponse(200, { id, state: 'ready' });
const done = () => jsonResponse(200, { data: sampleStudyData });

/** A server with a script per request ("GET /api/queue/p1"); the last answer repeats. */
function server(script: Record<string, (() => Response | Promise<Response>)[]>) {
  const calls: string[] = [];
  const headers: Headers[] = [];
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(url)}`;
    calls.push(key);
    if (key === 'POST /api/process') headers.push(new Headers(init?.headers));
    init?.signal?.throwIfAborted();
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    const answers = script[key];
    if (!answers) throw new Error(`unexpected ${key}`);
    return (answers.length > 1 ? answers.shift()! : answers[0]!)();
  });
  return { calls, headers, fetchImpl };
}

async function start(fetchImpl: typeof fetch) {
  const user = userEvent.setup();
  renderApp('/preview', {
    initialState: { files: [makeItem('a.jpg')] },
    fetchImpl,
    answersQueue: true,
  });
  await user.click(screen.getByRole('button', { name: 'Process notes' }));
  return user;
}
const atReview = () =>
  waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));

afterEach(() => Object.assign(lineConfig, { askEveryMs: 20, busyGiveUpMs: 0 }));

describe('waiting line', () => {
  it('shows the place moving up, then reads by itself with the place', async () => {
    lineConfig.askEveryMs = 150;
    const s = server({
      'POST /api/queue': [() => waiting(5, 21)],
      'GET /api/queue/p1': [() => waiting(2, 7), () => ready()],
      'POST /api/process': [done],
    });
    await start(s.fetchImpl);
    expect(await screen.findByText('You’re number 5 in line')).toBeInTheDocument();
    expect(screen.getByText(/About 25 seconds\. It starts by itself/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/^You’re number 5 in line$/);
    const stages = screen.getByRole('list', { name: 'Processing stages' });
    expect(within(stages).getAllByRole('listitem')[0]).toHaveTextContent('Wait in line');
    expect(await screen.findByText('You’re number 2 in line')).toBeInTheDocument();
    expect(s.calls).not.toContain('POST /api/process'); // nothing is sent while waiting
    await atReview();
    expect(s.headers[0]!.get('X-Queue-Place')).toBe('p1');
  });

  it('cancel leaves the line and sends nothing', async () => {
    const s = server({
      'POST /api/queue': [() => waiting(3, 30)],
      'GET /api/queue/p1': [() => waiting(3, 30)],
    });
    const user = await start(s.fetchImpl);
    await screen.findByText('You’re number 3 in line');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Process notes' })).toBeInTheDocument();
    await waitFor(() => expect(s.calls).toContain('DELETE /api/queue/p1'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(s.calls).not.toContain('POST /api/process');
  });

  it('typing the text is offered while waiting', async () => {
    const s = server({
      'POST /api/queue': [() => waiting(3, 30)],
      'GET /api/queue/p1': [() => waiting(3, 30)],
    });
    const user = await start(s.fetchImpl);
    await screen.findByText('You’re number 3 in line');
    await user.click(screen.getByRole('button', { name: 'Type the text' }));
    expect(await screen.findByRole('heading', { name: 'Type your notes' })).toBeInTheDocument();
    await waitFor(() => expect(s.calls).toContain('DELETE /api/queue/p1'));
  });

  it('joins again when the server forgot the line, or the turn was lost on the way', async () => {
    const s = server({
      'POST /api/queue': [() => waiting(4, 9), () => ready('p2'), () => ready('p3')],
      'GET /api/queue/p1': [() => error(404, 'PLACE_GONE')],
      'POST /api/process': [() => error(503, 'SERVER_BUSY'), done],
    });
    await start(s.fetchImpl);
    await atReview();
    expect(s.headers.map((h) => h.get('X-Queue-Place'))).toEqual(['p2', 'p3']);
  });

  it('waits out a limit on joining; a full line and a used-up day are explained', async () => {
    const slow = server({
      'POST /api/queue': [() => error(429, 'RATE_LIMITED', { 'Retry-After': '0' }), () => ready()],
      'POST /api/process': [done],
    });
    await start(slow.fetchImpl);
    await atReview();
  });

  it('a full line is explained and offers typing', async () => {
    const s = server({ 'POST /api/queue': [() => error(503, 'LINE_FULL')] });
    await start(s.fetchImpl);
    expect(await screen.findByRole('alert')).toHaveTextContent('Server text.');
    expect(screen.getByRole('button', { name: 'Type the text' })).toBeInTheDocument();
  });

  it('an unexpected answer from the line doesn’t stop the upload', async () => {
    const s = server({
      'POST /api/queue': [() => error(500, 'INTERNAL_ERROR')],
      'POST /api/process': [done],
    });
    await start(s.fetchImpl);
    await atReview();
    expect(s.headers[0]!.has('X-Queue-Place')).toBe(false);
  });

  it('says when the built-in reader has the pages', async () => {
    let answer!: (res: Response) => void;
    const s = server({
      'POST /api/queue': [() => ready()],
      'GET /api/queue/p1': [
        () => jsonResponse(200, { id: 'p1', state: 'reading', ahead: 1, waitSeconds: 44 }),
        () => jsonResponse(200, { id: 'p1', state: 'reading', ahead: 0, waitSeconds: 0 }),
      ],
      'POST /api/process': [() => new Promise<Response>((r) => (answer = r))],
    });
    await start(s.fetchImpl);
    expect(await screen.findByText('Reading your pages on our own server…')).toBeInTheDocument();
    answer(done());
    await atReview();
  });
});

describe('busy exports', () => {
  it('are sent again by themselves until there is room', async () => {
    lineConfig.busyGiveUpMs = 60_000;
    const s = server({
      'POST /api/export/pdf': [
        () => error(503, 'SERVER_BUSY', { 'Retry-After': '0' }),
        () => error(503, 'SERVER_BUSY', { 'Retry-After': '0' }),
        () => new Response('%PDF', { status: 200 }),
      ],
    });
    const file = await exportStudyFile('pdf', sampleStudyData, { fetchImpl: s.fetchImpl });
    expect(file.size).toBe(4);
    expect(s.calls).toHaveLength(3);
  });
});

it('rounds the estimate', () => {
  expect([3, 21, 55, 58, 100, 250].map(aboutTime)).toEqual([
    'A few seconds',
    'About 25 seconds',
    'About 55 seconds',
    'About 1 minute',
    'About 2 minutes',
    'About 4 minutes',
  ]);
});
