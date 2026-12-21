import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { sampleStudyData } from './fixtures/studyData';
import { jsonResponse, makeFile, makeItem, renderApp } from './helpers';

describe('Add pages workflow', () => {
  it('says what was added, skipped as already in the notes, or refused; keeps the list on error', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const fetchImpl = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(503, { error: { code: 'AI_NOT_CONFIGURED', message: 'no key' } }),
      )
      .mockImplementationOnce(async () => jsonResponse(200, { data: sampleStudyData }));
    const existing = makeItem('cells-1.jpg');
    renderApp('/add-pages', {
      initialState: { studyData: sampleStudyData, files: [existing] },
      fetchImpl,
    });
    expect(screen.getByTestId('pages-left')).toHaveTextContent(
      `These notes have ${sampleStudyData.pages.length} of 50 pages, so you can add up to ${
        50 - sampleStudyData.pages.length
      } more.`,
    );

    await user.upload(screen.getByLabelText('Upload notes'), [
      makeFile('cells-1.jpg', 'image/jpeg', 2048), // the page these notes were made from
      makeFile('new.jpg', 'image/jpeg', 4096),
      makeFile('notes.docx', 'application/msword'),
    ]);

    const list = await screen.findByRole('list', { name: 'New pages' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([expect.stringContaining('new.jpg')]);
    expect(screen.getByTestId('added-note')).toHaveTextContent(
      'Added 1 file · 1 file already added, skipped · 1 file couldn’t be added',
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('cells-1.jpg is already in these notes, so it was skipped.');
    expect(alert).toHaveTextContent('notes.docx isn’t a JPG, PNG or PDF.');

    await user.click(screen.getByRole('button', { name: 'Read 1 new file' }));
    expect(await screen.findByText('Your notes couldn’t be processed')).toBeInTheDocument();
    // Only the new page was sent.
    const sent = (fetchImpl.mock.calls[0]![1]!.body as FormData).getAll('files') as File[];
    expect(sent.map((f) => f.name)).toEqual(['new.jpg']);
    expect(screen.getByRole('list', { name: 'New pages' })).toHaveTextContent('new.jpg');

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/review'));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
