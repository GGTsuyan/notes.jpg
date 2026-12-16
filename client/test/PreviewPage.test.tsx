import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { makeFile, makeItem, renderApp } from './helpers';

vi.mock('../src/lib/pdf', () => ({
  renderPdfThumbnail: vi.fn(async () => ({ url: 'blob:test/pdf-thumb', pageCount: 3 })),
}));

function pageNames() {
  const list = screen.getByRole('list', { name: 'Pages' });
  return within(list)
    .getAllByRole('listitem')
    .map((li) => li.getAttribute('aria-label'))
    .filter(Boolean);
}

const threeFiles = () => [makeItem('a.jpg'), makeItem('b.png', 'image/png'), makeItem('c.jpg')];

describe('PreviewPage', () => {
  it('shows image thumbnails and PDF page counts', async () => {
    renderApp('/preview', {
      initialState: { files: [makeItem('a.jpg'), makeItem('doc.pdf', 'application/pdf')] },
    });
    expect(screen.getByRole('img', { name: 'Preview of a.jpg' })).toHaveAttribute(
      'src',
      'blob:test/a.jpg',
    );
    expect(await screen.findByRole('img', { name: 'Preview of doc.pdf' })).toHaveAttribute(
      'src',
      'blob:test/pdf-thumb',
    );
    expect(screen.getByText('PDF · 3 pages')).toBeInTheDocument();
    expect(screen.getByText('2 files · 4 pages')).toBeInTheDocument();
  });

  it('reorders pages with the accessible move buttons', async () => {
    const user = userEvent.setup();
    renderApp('/preview', { initialState: { files: threeFiles() } });
    expect(screen.getByRole('button', { name: 'Move a.jpg earlier' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move c.jpg later' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Move c.jpg earlier' }));
    expect(pageNames()).toEqual(['Page 1 of 3: a.jpg', 'Page 2 of 3: c.jpg', 'Page 3 of 3: b.png']);
    expect(screen.getByText('c.jpg moved to position 2 of 3.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Move a.jpg later' }));
    expect(pageNames()[0]).toBe('Page 1 of 3: c.jpg');
  });

  it('reorders pages by drag and drop', () => {
    renderApp('/preview', { initialState: { files: threeFiles() } });
    const items = within(screen.getByRole('list', { name: 'Pages' })).getAllByRole('listitem');
    const store: Record<string, string> = {};
    const dataTransfer = {
      setData: (k: string, v: string) => (store[k] = v),
      getData: (k: string) => store[k],
      get types() {
        return Object.keys(store);
      },
      effectAllowed: 'all',
      dropEffect: 'none',
    };
    fireEvent.dragStart(items[0]!, { dataTransfer });
    fireEvent.dragOver(items[2]!, { dataTransfer });
    fireEvent.drop(items[2]!, { dataTransfer });
    expect(pageNames()).toEqual(['Page 1 of 3: b.png', 'Page 2 of 3: c.jpg', 'Page 3 of 3: a.jpg']);
  });

  it('removes pages and returns home when the last one is removed', async () => {
    const user = userEvent.setup();
    renderApp('/preview', { initialState: { files: [makeItem('a.jpg'), makeItem('b.jpg')] } });
    await user.click(screen.getByRole('button', { name: 'Remove a.jpg' }));
    expect(pageNames()).toEqual(['Page 1 of 1: b.jpg']);
    await user.click(screen.getByRole('button', { name: 'Remove b.jpg' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/));
  });

  it('adds more files and validates them', async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderApp('/preview', { initialState: { files: [makeItem('a.jpg')] } });
    await user.click(screen.getByRole('button', { name: 'Add files' }));
    await user.upload(screen.getByLabelText('Add more files'), [
      makeFile('more.png', 'image/png'),
      makeFile(
        'notes.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
    ]);
    expect(pageNames()).toEqual(['Page 1 of 2: a.jpg', 'Page 2 of 2: more.png']);
    expect(screen.getByRole('alert')).toHaveTextContent('notes.docx isn’t a JPG, PNG or PDF.');
  });
});
