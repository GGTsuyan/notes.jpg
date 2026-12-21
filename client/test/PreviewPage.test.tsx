import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderPdfThumbnail } from '../src/lib/pdf';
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

  it('opens a larger view of a page; Esc closes it and focus returns to the page', async () => {
    const user = userEvent.setup();
    renderApp('/preview', { initialState: { files: threeFiles() } });
    await user.click(screen.getByRole('button', { name: 'View b.png larger' }));
    const dialog = screen.getByRole('dialog', { name: /b\.png/ });
    expect(within(dialog).getByRole('img', { name: 'Larger view of b.png' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Close larger view' })).toHaveFocus();
    // Thumbnails keep their own names (e2e looks them up).
    expect(screen.getByRole('img', { name: 'Preview of b.png' })).toBeInTheDocument();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('dialog', { name: /c\.jpg/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View c.jpg larger' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'View a.jpg larger' }));
    await user.click(screen.getByRole('button', { name: 'Close larger view' }));
    expect(screen.getByRole('button', { name: 'View a.jpg larger' })).toHaveFocus();
  });

  it('removes several pages in Select mode after confirming', async () => {
    const user = userEvent.setup();
    renderApp('/preview', { initialState: { files: threeFiles() } });
    await user.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.getByRole('button', { name: 'Remove selected (0)' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Select a.jpg' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select c.jpg' }));
    expect(screen.getByTestId('select-count')).toHaveTextContent('2 of 3 selected');

    await user.click(screen.getByRole('button', { name: 'Remove selected (2)' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Remove 2 pages?');
    // Keep cancels without removing anything.
    expect(screen.getByRole('button', { name: 'Keep' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Keep' }));
    expect(pageNames()).toHaveLength(3);

    await user.click(screen.getByRole('button', { name: 'Remove selected (2)' }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(pageNames()).toEqual(['Page 1 of 1: b.png']);
    expect(screen.getByText('2 pages removed.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Process notes' })).toBeInTheDocument();
  });

  it('selects all and clears the selection', async () => {
    const user = userEvent.setup();
    renderApp('/preview', { initialState: { files: threeFiles() } });
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByRole('button', { name: 'Remove selected (3)' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.getByRole('button', { name: 'Remove selected (0)' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Process notes' })).toBeInTheDocument();
  });

  it('says how many more files fit and explains skipped duplicates', async () => {
    const user = userEvent.setup();
    const a = makeItem('a.jpg');
    renderApp('/preview', { initialState: { files: [a] } });
    expect(screen.getByTestId('files-left')).toHaveTextContent('You can add 9 more files');
    expect(screen.getByRole('button', { name: 'Add files' })).toHaveAccessibleDescription('9 more');
    await user.upload(screen.getByLabelText('Add more files'), [
      makeFile('a.jpg', 'image/jpeg', 2048), // same name, size and date as the page already added
      makeFile('b.jpg', 'image/jpeg', 4096),
    ]);
    expect(pageNames()).toEqual(['Page 1 of 2: a.jpg', 'Page 2 of 2: b.jpg']);
    expect(screen.getByTestId('added-note')).toHaveTextContent(
      'Added 1 file · 1 file already added, skipped',
    );
    expect(screen.getByRole('alert')).toHaveTextContent('a.jpg is already added.');
    expect(screen.getByTestId('files-left')).toHaveTextContent('You can add 8 more files');
  });

  it('says when the file limit is reached', () => {
    const files = Array.from({ length: 10 }, (_, i) => makeItem(`p${i}.jpg`));
    renderApp('/preview', { initialState: { files } });
    expect(screen.getByTestId('files-left')).toHaveTextContent('File limit reached');
    expect(screen.getByRole('button', { name: 'File limit reached' })).toBeDisabled();
  });

  it('warns before processing when the PDFs have more pages than can be read at once', async () => {
    vi.mocked(renderPdfThumbnail).mockResolvedValueOnce({ url: 'blob:test/big', pageCount: 60 });
    renderApp('/preview', {
      initialState: { files: [makeItem('a.jpg'), makeItem('big.pdf', 'application/pdf')] },
    });
    expect(await screen.findByText('2 files · 61 pages')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'These files have 61 pages. Up to 50 pages can be read at once — remove 11 pages',
    );
  });

  it('keeps the files and their order when going back home and returning', async () => {
    const user = userEvent.setup();
    renderApp('/preview', { initialState: { files: threeFiles() } });
    await user.click(screen.getByRole('button', { name: 'Move c.jpg earlier' }));
    await user.click(screen.getByRole('link', { name: /Upload/ }));
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
    await user.click(screen.getByRole('link', { name: /Continue with 3 files/ }));
    expect(screen.getByTestId('location')).toHaveTextContent('/preview');
    expect(pageNames()).toEqual(['Page 1 of 3: a.jpg', 'Page 2 of 3: c.jpg', 'Page 3 of 3: b.png']);
  });
});
