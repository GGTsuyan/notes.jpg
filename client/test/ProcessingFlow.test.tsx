import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setShrinkRunnerForTests } from '../src/lib/shrink';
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
