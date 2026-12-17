import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { sampleStudyData } from './fixtures/studyData';
import { makeFile, makeItem, renderApp } from './helpers';

const MB = 1024 * 1024;

describe('HomePage', () => {
  it('shows the headline, sub-headline, one primary button, the quiet open link and the privacy note', () => {
    renderApp('/');
    expect(screen.getByText('Turn your notes into a study guide.')).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Choose files',
      'Open a notes.jpg file',
    ]);
    expect(screen.getByRole('button', { name: 'Choose files' })).toBeInTheDocument();
    expect(
      screen.getByText(/JPG, PNG or PDF · up to 10 files · photos up to 40 MB, PDFs 10 MB/),
    ).toBeInTheDocument();
    expect(screen.getByText(/don’t upload anything sensitive/)).toBeInTheDocument();
  });

  it('accepts valid files and goes to /preview', async () => {
    const user = userEvent.setup();
    renderApp('/');
    await user.upload(screen.getByLabelText('Upload notes'), [
      makeFile('page1.jpg', 'image/jpeg'),
      makeFile('page2.pdf', 'application/pdf'),
    ]);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/preview'));
    expect(screen.getByRole('heading', { name: 'Preview pages' })).toBeInTheDocument();
    expect(screen.getByText('page1.jpg')).toBeInTheDocument();
    expect(screen.getByText('page2.pdf')).toBeInTheDocument();
  });

  it('rejects unsupported, empty and oversized files with inline messages', async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderApp('/');
    await user.upload(screen.getByLabelText('Upload notes'), [
      makeFile('photo.heic', 'image/heic'),
      makeFile('empty.png', 'image/png', 0),
      makeFile('huge.jpg', 'image/jpeg', 41 * MB),
      makeFile('huge.pdf', 'application/pdf', 11 * MB),
    ]);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('photo.heic isn’t a JPG, PNG or PDF.');
    expect(alert).toHaveTextContent('empty.png is empty.');
    expect(alert).toHaveTextContent('huge.jpg is 41 MB. Photos can be up to 40 MB.');
    expect(alert).toHaveTextContent('huge.pdf is 11 MB. The limit is 10 MB per PDF.');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
  });

  it('enforces the file count limit and keeps the files that fit', async () => {
    const user = userEvent.setup();
    renderApp('/');
    const files = Array.from({ length: 12 }, (_, i) => makeFile(`p${i}.png`, 'image/png', 100, i));
    await user.upload(screen.getByLabelText('Upload notes'), files);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You can add up to 10 files. 2 files were not added.',
    );
    expect(screen.getByRole('link', { name: /continue with 10 files/i })).toHaveAttribute(
      'href',
      '/preview',
    );
  });

  it('accepts files dropped on the drop zone', async () => {
    renderApp('/');
    const zone = screen.getByText(/Drag photos or PDFs/).parentElement!;
    const file = makeFile('dropped.jpg', 'image/jpeg');
    const dataTransfer = { files: [file], types: ['Files'], dropEffect: 'none' };
    fireEvent.dragEnter(zone, { dataTransfer });
    expect(screen.getByText('Drop to add your notes')).toBeInTheDocument();
    fireEvent.drop(zone, { dataTransfer });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/preview'));
  });

  it('opens the picker from the keyboard-focusable primary button', async () => {
    const user = userEvent.setup();
    renderApp('/');
    const input = screen.getByLabelText<HTMLInputElement>('Upload notes');
    let opened = 0;
    input.addEventListener('click', () => (opened += 1));
    await user.tab(); // logo link
    await user.tab();
    expect(screen.getByRole('button', { name: 'Choose files' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(opened).toBe(1);
  });

  it('offers to continue an existing session or saved draft', () => {
    renderApp('/', { initialState: { files: [makeItem('a.jpg')], studyData: sampleStudyData } });
    expect(screen.getByRole('link', { name: /continue with 1 file/i })).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /continue editing “Biology Notes: Cells”/i }),
    ).toHaveAttribute('href', '/review');
  });
});
