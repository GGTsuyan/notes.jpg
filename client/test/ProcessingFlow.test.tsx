import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setShrinkRunnerForTests } from '../src/lib/shrink';
import { beginWake } from '../src/lib/wake';
import { sampleStudyData } from './fixtures/studyData';
import { jsonResponse, makeItem, renderApp } from './helpers';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('Processing flow on /preview', () => {
  it('shows the uploading state, then an honest error with retry on 404', async () => {
    const user = userEvent.setup();
    const pending = deferred<Response>();
    const fetchImpl = vi
      .fn()
      .mockImplementationOnce(() => pending.promise)
      .mockImplementationOnce(async () =>
        jsonResponse(503, { error: { code: 'AI_NOT_CONFIGURED', message: 'no key' } }),
      );
    renderApp('/preview', { initialState: { files: [makeItem('a.jpg')] }, fetchImpl });

    await user.click(screen.getByRole('button', { name: 'Process notes' }));
    expect(screen.getByRole('status')).toHaveTextContent('Uploading and reading 1 file…');
    expect(screen.getByRole('button', { name: 'Remove a.jpg' })).toBeDisabled();

    pending.resolve(
      jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Route not found' } }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Your notes couldn’t be processed');
    expect(alert).toHaveTextContent('Note processing isn’t available on this server yet.');
    expect(alert).toHaveTextContent('Your pages are still here, in the same order.');
    expect(screen.getByRole('img', { name: 'Preview of a.jpg' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/preview');

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/isn’t set up on this server yet/)).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole('button', { name: 'Back to pages' }));
    expect(screen.getByRole('button', { name: 'Process notes' })).toBeInTheDocument();
  });

  it('hides retry for non-retryable validation errors', async () => {
    const user = userEvent.setup();
    const fetchImpl = vi.fn(async () =>
      jsonResponse(400, { error: { code: 'VALIDATION_ERROR', message: 'a.jpg is not an image' } }),
    );
    renderApp('/preview', { initialState: { files: [makeItem('a.jpg')] }, fetchImpl });
    await user.click(screen.getByRole('button', { name: 'Process notes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('a.jpg is not an image');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('shows a network error', async () => {
    const user = userEvent.setup();
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    renderApp('/preview', { initialState: { files: [makeItem('a.jpg')] }, fetchImpl });
    await user.click(screen.getByRole('button', { name: 'Process notes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t reach the server/);
  });

  it('can cancel while uploading', async () => {
    const user = userEvent.setup();
    const fetchImpl = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        }),
    );
    renderApp('/preview', { initialState: { files: [makeItem('a.jpg')] }, fetchImpl });
    await user.click(screen.getByRole('button', { name: 'Process notes' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Process notes' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('goes to /review with the returned StudyData on success and saves the draft', async () => {
    const user = userEvent.setup();
    const fetchImpl = vi.fn(async () => jsonResponse(200, { data: sampleStudyData }));
    renderApp('/preview', { initialState: { files: [makeItem('a.jpg')] }, fetchImpl });
    await user.click(screen.getByRole('button', { name: 'Process notes' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
    expect(screen.getByLabelText('Document title')).toHaveValue('Biology Notes: Cells');
    // Draft writes are debounced.
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem('notesjpg:draft:v1')!).title).toBe(
        'Biology Notes: Cells',
      ),
    );
  });
});

describe('Processing stages', () => {
  it('shows real stages (no percentages), the elapsed time and Cancel', async () => {
    const user = userEvent.setup();
    const pending = deferred<Response>();
    const fetchImpl = vi.fn(() => pending.promise);
    renderApp('/preview', { initialState: { files: [makeItem('a.jpg')] }, fetchImpl });
    await user.click(screen.getByRole('button', { name: 'Process notes' }));

    const stages = screen.getByRole('list', { name: 'Processing stages' });
    const items = within(stages).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Upload and read 1 file(in progress)',
      'Prepare study materials(next)',
    ]);
    expect(screen.getByTestId('elapsed')).toHaveTextContent(/^0:0\d$/);
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();

    // The server is asleep: a "Wake the server" stage appears and stays as done.
    let endWake = () => {};
    act(() => {
      endWake = beginWake();
    });
    expect(screen.getByText('Waking up the server…')).toBeInTheDocument();
    expect(within(stages).getAllByRole('listitem')[0]).toHaveTextContent(
      'Wake the server(in progress)',
    );
    act(() => endWake());
    expect(within(stages).getAllByRole('listitem')[0]).toHaveTextContent('Wake the server(done)');
    expect(screen.getByText('Uploading and reading 1 file…')).toBeInTheDocument();

    pending.resolve(jsonResponse(200, { data: sampleStudyData }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
  });

  it('cancelling while the answer is read goes back to the pages without an error', async () => {
    const user = userEvent.setup();
    const fetchImpl = vi.fn(
      async (_url: RequestInfo | URL, init?: RequestInit) =>
        ({
          ok: true,
          status: 200,
          headers: new Headers({ 'Content-Type': 'application/json' }),
          json: () =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () =>
                reject(new DOMException('aborted', 'AbortError')),
              );
            }),
        }) as unknown as Response,
    );
    renderApp('/preview', { initialState: { files: [makeItem('a.jpg')] }, fetchImpl });
    await user.click(screen.getByRole('button', { name: 'Process notes' }));
    expect(await screen.findByText('Preparing your study materials…')).toBeInTheDocument();
    const stages = screen.getByRole('list', { name: 'Processing stages' });
    expect(within(stages).getAllByRole('listitem')[0]).toHaveTextContent('(done)');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Process notes' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Preview of a.jpg' })).toBeInTheDocument();
  });
});

describe('Lighter uploads', () => {
  afterEach(() => setShrinkRunnerForTests(null));

  it('sends the shrunk JPEG copy to /api/process and keeps the full-size file in the session', async () => {
    setShrinkRunnerForTests(async () => ({
      blob: new Blob([new Uint8Array(900)], { type: 'image/jpeg' }),
      width: 1500,
      height: 2000,
    }));
    const user = userEvent.setup();
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse(200, { data: sampleStudyData }),
    );
    const big = makeItem('IMG_9.png', 'image/png', 14 * 1024 * 1024);
    const pdf = makeItem('doc.pdf', 'application/pdf');
    renderApp('/preview', { initialState: { files: [big, pdf] }, fetchImpl });
    await user.click(screen.getByRole('button', { name: 'Process notes' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
    const sent = (fetchImpl.mock.calls[0]![1]!.body as FormData).getAll('files') as File[];
    expect(
      sent.map((f) => [f.name, f.type, f.type === 'application/pdf' ? 'pdf' : f.size]),
    ).toEqual([
      ['IMG_9.jpg', 'image/jpeg', 900],
      ['doc.pdf', 'application/pdf', 'pdf'],
    ]);
  });
});
