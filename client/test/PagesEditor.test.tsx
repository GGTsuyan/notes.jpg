import type { StudyData } from '@notes-jpg/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UploadItem } from '../src/lib/files';
import { sampleStudyData } from './fixtures/studyData';
import { makeItem, renderApp } from './helpers';

const pdfMock = vi.hoisted(() => ({
  renderPdfPage: vi.fn(),
  releasePdfDocuments: vi.fn(),
  renderPdfThumbnail: vi.fn(),
}));
vi.mock('../src/lib/pdf', () => pdfMock);

const DRAFT_KEY = 'notesjpg:draft:v1';
const savedDraft = () => JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as StudyData;

const data: StudyData = {
  ...sampleStudyData,
  pages: [
    sampleStudyData.pages[0]!,
    {
      id: 'p2',
      sourceName: 'lecture.pdf (page 1)',
      extractedText: 'Mitochondria produce ATP.',
      confidence: 'medium',
      unclearSegments: ['arrow near ribosome'],
    },
    {
      id: 'p3',
      sourceName: 'lecture.pdf (page 2)',
      extractedText: 'Ribosomes make proteins.',
      confidence: 'low',
      unclearSegments: [],
    },
    {
      id: 'p4',
      sourceName: 'lost.jpg',
      extractedText: 'Nucleus holds DNA.',
      confidence: 'high',
      unclearSegments: [],
    },
  ],
  warnings: [
    { code: 'unclear_text', message: 'An arrow on page 2 was hard to read.', pageId: 'p2' },
    { code: 'partial_page', message: 'The bottom of page 3 is cut off.', pageId: 'p3' },
  ],
};

let photo: UploadItem;
let lecture: UploadItem;

beforeEach(() => {
  pdfMock.renderPdfPage.mockReset();
  pdfMock.releasePdfDocuments.mockReset();
  pdfMock.renderPdfPage.mockImplementation((_file: File, page: number) =>
    Promise.resolve({ url: `blob:pdf/page-${page}`, pageCount: 2 }),
  );
  photo = makeItem('cells-1.jpg');
  lecture = makeItem('lecture.pdf', 'application/pdf');
});

async function openPages(initial: { files?: UploadItem[]; keptOriginals?: UploadItem[] } = {}) {
  const user = userEvent.setup();
  const view = renderApp('/review', {
    initialState: { studyData: data, files: [photo, lecture], ...initial },
    draftDebounceMs: 0,
  });
  await user.click(screen.getByRole('tab', { name: /Pages/ }));
  return { user, ...view };
}

const pageWarningList = () => within(screen.getByRole('list', { name: 'Warnings for this page' }));
const counter = () => screen.getByText(/^Page \d+ of \d+$/);

describe('PagesEditor page by page', () => {
  it('starts page by page with the photo next to its text', async () => {
    await openPages();
    expect(counter()).toHaveTextContent('Page 1 of 4');
    expect(screen.getByRole('img', { name: 'Original of page 1' })).toHaveAttribute(
      'src',
      photo.url,
    );
    expect(screen.getByLabelText('Text of page 1')).toHaveValue(
      'The cell is the basic unit of life.',
    );
    expect(screen.queryByLabelText('Text of page 2')).not.toBeInTheDocument();
    expect(screen.getByText('Read clearly')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    expect(
      screen.getByText(/never rereads or overwrites text you’ve corrected/),
    ).toBeInTheDocument();
  });

  it('switches pages, renders only the current PDF page and shows its notes', async () => {
    const { user } = await openPages();
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(counter()).toHaveTextContent('Page 2 of 4');
    expect(screen.getByText('lecture.pdf (page 1)')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: 'Original of page 2' })).toHaveAttribute(
      'src',
      'blob:pdf/page-1',
    );
    expect(pdfMock.renderPdfPage).toHaveBeenCalledWith(lecture.file, 1, expect.anything());
    // Only page 1 of the PDF (plus page 2 prepared ahead) — never the whole document.
    await waitFor(() => expect(pdfMock.renderPdfPage).toHaveBeenCalledTimes(2));
    expect(pdfMock.renderPdfPage).toHaveBeenLastCalledWith(lecture.file, 2, expect.anything());

    expect(screen.getByText('Partly unclear')).toBeInTheDocument();
    expect(screen.getByText('arrow near ribosome')).toBeInTheDocument();
    expect(pageWarningList().getByText('An arrow on page 2 was hard to read.')).toBeVisible();
    expect(screen.getByText('Some words were hard to read')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Go to page'), '2');
    expect(counter()).toHaveTextContent('Page 3 of 4');
    expect(screen.getByRole('img', { name: 'Original of page 3' })).toHaveAttribute(
      'src',
      'blob:pdf/page-2',
    );
    expect(pdfMock.renderPdfPage).toHaveBeenCalledTimes(2); // cached
    expect(pageWarningList().getByText('The bottom of page 3 is cut off.')).toBeVisible();
    expect(
      pageWarningList().queryByText('An arrow on page 2 was hard to read.'),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Page 3 · hard to read' })).toBeInTheDocument();
  });

  it('keeps edits when switching pages and saves them', async () => {
    const { user } = await openPages();
    const first = screen.getByLabelText('Text of page 1');
    await user.clear(first);
    await user.type(first, 'Cells are the unit of life.');
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await user.type(screen.getByLabelText('Text of page 2'), ' Fixed.');
    await user.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(screen.getByLabelText('Text of page 1')).toHaveValue('Cells are the unit of life.');
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByLabelText('Text of page 2')).toHaveValue('Mitochondria produce ATP. Fixed.');
    await waitFor(() => {
      const d = savedDraft();
      expect(d.pages[0]!.extractedText).toBe('Cells are the unit of life.');
      expect(d.pages[1]!.extractedText).toBe('Mitochondria produce ATP. Fixed.');
    });
    expect(document.getElementById('edit-page-p2-text')).toBe(
      screen.getByLabelText('Text of page 2'),
    );
  });

  it('shows a calm placeholder when the original is not in this session', async () => {
    const { user } = await openPages();
    await user.selectOptions(screen.getByLabelText('Go to page'), '3');
    expect(counter()).toHaveTextContent('Page 4 of 4');
    expect(screen.getByText('Original photo not available in this session')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Original of/ })).not.toBeInTheDocument();
    const text = screen.getByLabelText('Text of page 4');
    await user.type(text, ' Still editable.');
    expect(text).toHaveValue('Nucleus holds DNA. Still editable.');
  });

  it('shows the placeholder when a PDF cannot be rendered or has other pages', async () => {
    pdfMock.renderPdfPage.mockImplementation(() =>
      Promise.resolve({ url: 'blob:pdf/x', pageCount: 1 }),
    );
    const { user } = await openPages();
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    // "lecture.pdf (page 1)" came from a PDF with several pages: a one-page PDF isn't it.
    expect(
      await screen.findByText('Original photo not available in this session'),
    ).toBeInTheDocument();

    pdfMock.renderPdfPage.mockImplementation(() => Promise.reject(new Error('broken')));
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(
      await screen.findByText('Original photo not available in this session'),
    ).toBeInTheDocument();
  });

  it('finds originals of pages added later among kept originals', async () => {
    await openPages({ files: [], keptOriginals: [photo] });
    expect(screen.getByRole('img', { name: 'Original of page 1' })).toHaveAttribute(
      'src',
      photo.url,
    );
  });

  it('switches pages with the arrow keys unless typing', async () => {
    const { user } = await openPages();
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(counter()).toHaveTextContent('Page 2 of 4');
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(counter()).toHaveTextContent('Page 3 of 4');
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(counter()).toHaveTextContent('Page 2 of 4');

    const text = screen.getByLabelText('Text of page 2');
    await user.click(text);
    await user.keyboard('{ArrowLeft}{ArrowRight}');
    expect(counter()).toHaveTextContent('Page 2 of 4');

    // From a button: focus stays usable at the ends.
    screen.getByRole('button', { name: 'Previous page' }).focus();
    await user.keyboard('{ArrowLeft}');
    expect(counter()).toHaveTextContent('Page 1 of 4');
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await user.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(screen.getByRole('button', { name: 'Next page' })).toHaveFocus();
  });

  it('zooms the original in and out', async () => {
    const { user } = await openPages();
    const img = screen.getByRole('img', { name: 'Original of page 1' });
    expect(img).toHaveClass('w-full');
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(img).toHaveClass('w-[150%]');
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(img).toHaveClass('w-[200%]');
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(img).toHaveClass('w-[150%]');
    await user.click(screen.getByRole('button', { name: 'Fit to width' }));
    expect(img).toHaveClass('w-full');
  });

  it('has a Photo / Text toggle for small screens', async () => {
    const { user } = await openPages();
    const photoButton = screen.getByRole('button', { name: 'Photo' });
    const textButton = screen.getByRole('button', { name: 'Text' });
    expect(textButton).toHaveAttribute('aria-pressed', 'true');
    await user.click(photoButton);
    expect(photoButton).toHaveAttribute('aria-pressed', 'true');
    expect(textButton).toHaveAttribute('aria-pressed', 'false');
  });

  it('cleans up rendered PDF pages when it goes away', async () => {
    const { user, unmount } = await openPages();
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByRole('img', { name: 'Original of page 2' });
    await waitFor(() => expect(pdfMock.renderPdfPage).toHaveBeenCalledTimes(2));
    vi.mocked(URL.revokeObjectURL).mockClear();
    act(() => unmount());
    expect(pdfMock.releasePdfDocuments).toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pdf/page-1');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pdf/page-2');
  });
});

describe('PagesEditor list view', () => {
  it('toggles to all pages and back', async () => {
    const { user } = await openPages();
    await user.click(screen.getByRole('button', { name: 'Show all pages' }));
    for (let i = 1; i <= 4; i++) expect(screen.getByLabelText(`Text of page ${i}`)).toBeVisible();
    expect(screen.queryByText(/^Page \d+ of \d+$/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Text of page 3'), ' More.');
    await user.click(screen.getByRole('button', { name: 'Check page by page' }));
    expect(counter()).toHaveTextContent('Page 1 of 4');
    await user.selectOptions(screen.getByLabelText('Go to page'), '2');
    expect(screen.getByLabelText('Text of page 3')).toHaveValue('Ribosomes make proteins. More.');
  });

  it('starts with the list when no original is in this session', async () => {
    await openPages({ files: [], keptOriginals: [] });
    expect(screen.getByLabelText('Text of page 4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check page by page' })).toBeInTheDocument();
  });

  it('shows the placeholder for every page when checking page by page without originals', async () => {
    const { user } = await openPages({ files: [], keptOriginals: [] });
    await user.click(screen.getByRole('button', { name: 'Check page by page' }));
    expect(screen.getByText('Original photo not available in this session')).toBeInTheDocument();
    expect(pdfMock.renderPdfPage).not.toHaveBeenCalled();
  });
});
