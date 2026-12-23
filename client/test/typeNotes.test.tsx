import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { sampleStudyData } from './fixtures/studyData';
import { jsonResponse, makeFile, makeItem, renderApp } from './helpers';

const failed = (code = 'AI_ERROR', status = 502) =>
  jsonResponse(status, { error: { code, message: 'The notes couldn’t be read this time.' } });
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

async function process(respond: () => Response) {
  const user = userEvent.setup();
  const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => respond());
  renderApp('/preview', {
    initialState: { files: [makeItem('a.jpg'), makeItem('b.jpg')] },
    fetchImpl,
  });
  await user.click(screen.getByRole('button', { name: 'Process notes' }));
  await screen.findByRole('alert');
  return { user, fetchImpl };
}

describe('Typing the text when no reader could read the pages', () => {
  it('makes the study set from the typed text and keeps the pages', async () => {
    const { user, fetchImpl } = await process(() => failed());
    await user.click(screen.getByRole('button', { name: 'Type the text' }));
    expect(screen.getByRole('heading', { name: 'Type your notes' })).toHaveFocus();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    const make = screen.getByRole('button', { name: 'Make study set' });
    expect(make).toBeDisabled();
    await user.type(screen.getByLabelText('Page 1'), 'Cell: basic unit');

    // Going back and returning keeps the text.
    await user.click(screen.getByRole('button', { name: 'Back to pages' }));
    expect(screen.getByRole('img', { name: 'Preview of b.jpg' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Process notes' }));
    await user.click(await screen.findByRole('button', { name: 'Type the text' }));
    expect(screen.getByLabelText('Page 1')).toHaveValue('Cell: basic unit');

    fetchImpl.mockImplementation(async () => jsonResponse(200, { data: sampleStudyData }));
    await user.click(screen.getByRole('button', { name: 'Make study set' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
    const last = fetchImpl.mock.calls.at(-1)!;
    expect(last[0]).toBe('/api/text');
    expect(bodyOf(last)).toEqual({
      files: [
        { name: 'a.jpg', pageCount: 1, text: 'Cell: basic unit' },
        { name: 'b.jpg', pageCount: 1, text: '' },
      ],
    });
  });

  it('shows a failure on the typing screen and keeps the text', async () => {
    const { user } = await process(() => failed());
    await user.click(screen.getByRole('button', { name: 'Type the text' }));
    await user.type(screen.getByLabelText('Page 2'), 'Atom: tiny');
    await user.click(screen.getByRole('button', { name: 'Make study set' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('couldn’t be read this time');
    expect(screen.getByLabelText('Page 2')).toHaveValue('Atom: tiny');
  });

  it.each([
    ['AI_NOT_CONFIGURED', 503],
    ['QUOTA_EXCEEDED', 429],
  ])('is offered after %s', async (code, status) => {
    await process(() => failed(code, status));
    expect(screen.getByRole('button', { name: 'Type the text' })).toBeInTheDocument();
  });

  it.each([
    ['CONTENT_DECLINED', 502],
    ['VALIDATION_ERROR', 400],
    ['RATE_LIMITED', 429],
  ])('is not offered after %s', async (code, status) => {
    await process(() => failed(code, status));
    expect(screen.queryByRole('button', { name: 'Type the text' })).not.toBeInTheDocument();
  });

  it('is offered when a reader answers but found no text at all', async () => {
    const empty = {
      ...sampleStudyData,
      pages: sampleStudyData.pages.map((p) => ({ ...p, extractedText: '' })),
      topics: [],
      definitions: [],
      flashcards: [],
      quiz: [],
    };
    await process(() => jsonResponse(200, { data: empty }));
    expect(screen.getByRole('alert')).toHaveTextContent('No text was found on these pages.');
    expect(screen.getByRole('button', { name: 'Type the text' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/preview');
  });

  it('works for added pages too', async () => {
    const user = userEvent.setup();
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) =>
      url === '/api/text' ? jsonResponse(200, { data: sampleStudyData }) : failed(),
    );
    renderApp('/add-pages', { initialState: { studyData: sampleStudyData }, fetchImpl });
    await user.upload(screen.getByLabelText('Upload notes'), makeFile('new.jpg', 'image/jpeg'));
    await user.click(await screen.findByRole('button', { name: 'Read 1 new file' }));
    await user.click(await screen.findByRole('button', { name: 'Type the text' }));
    await user.type(screen.getByLabelText('Page 1'), 'Atom: tiny');
    await user.click(screen.getByRole('button', { name: 'Make study set' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
    expect(bodyOf(fetchImpl.mock.calls.at(-1)!).files).toEqual([
      { name: 'new.jpg', pageCount: 1, text: 'Atom: tiny' },
    ]);
  });
});
