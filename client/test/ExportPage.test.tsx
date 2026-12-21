import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setShrinkRunnerForTests } from '../src/lib/shrink';
import { sampleStudyData } from './fixtures/studyData';
import { makeItem, renderApp } from './helpers';

describe('ExportPage', () => {
  it('leads with notes.jpg (selected by default), then HTML, PDF, DOCX and ZIP', async () => {
    const user = userEvent.setup();
    renderApp('/export', { initialState: { studyData: sampleStudyData } });
    const radios = screen.getAllByRole('radio');
    const jpg = screen.getByRole('radio', { name: /notes\.jpg/ });
    expect(radios[0]).toBe(jpg);
    expect(jpg).toBeEnabled();
    expect(jpg).toBeChecked();
    expect(
      screen.getByText(
        'One file. Rename it to .html to study, .pdf to print, .zip for everything.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(screen.getByText('Or download one format')).toBeInTheDocument();
    expect(screen.getByTestId('filename-preview')).toHaveTextContent('biology-notes-cells.jpg');
    expect(screen.getAllByRole('button')).toHaveLength(1); // one primary action
    for (const [name, file] of [
      [/Interactive study site/, 'biology-notes-cells.html'],
      [/Printable reviewer/, 'biology-notes-cells.pdf'],
      [/Word document/, 'biology-notes-cells.docx'],
      [/Complete package/, 'biology-notes-cells.zip'],
    ] as const) {
      const radio = screen.getByRole('radio', { name });
      expect(radio).toBeEnabled();
      await user.click(radio);
      expect(screen.getByTestId('filename-preview')).toHaveTextContent(file);
    }
    expect(screen.queryByText('Not available yet')).not.toBeInTheDocument();
    // jsdom has no IndexedDB (originalsSave 'unavailable'): notes.jpg and the package say this
    // browser can't keep the photos after a reload.
    expect(
      screen.getAllByText(/uploaded photos aren’t included — this browser can’t keep them/),
    ).toHaveLength(2);
    // No files are in memory, so originals can't be offered either.
    expect(screen.getByRole('radio', { name: /Original images/ })).toBeDisabled();
    expect(
      screen.getByText(/^Original images aren’t kept after a reload in this browser/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate' })).toBeEnabled();
  });

  it('disables originals when only PDFs were uploaded', () => {
    renderApp('/export', {
      initialState: { studyData: sampleStudyData, files: [makeItem('a.pdf', 'application/pdf')] },
    });
    expect(screen.getByRole('radio', { name: /Original images/ })).toBeDisabled();
    expect(screen.getByText(/only PDFs were uploaded/)).toBeInTheDocument();
  });

  it('downloads original images with slugged file names', async () => {
    const user = userEvent.setup();
    const clicks: string[] = [];
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicks.push(this.download);
    });
    renderApp('/export', {
      initialState: {
        studyData: sampleStudyData,
        files: [
          makeItem('IMG_1.JPG'),
          makeItem('doc.pdf', 'application/pdf'),
          makeItem('b.png', 'image/png'),
        ],
      },
    });
    const radio = screen.getByRole('radio', { name: /Original images/ });
    expect(radio).toBeEnabled();
    expect(radio).not.toBeChecked();
    expect(screen.queryByText(/uploaded photos aren’t included/)).not.toBeInTheDocument();
    await user.click(radio);
    expect(screen.getByTestId('filename-preview')).toHaveTextContent(
      'biology-notes-cells-page-1.jpg … biology-notes-cells-page-2.png (2 files)',
    );
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    expect(await screen.findByText('Started 2 downloads.')).toBeInTheDocument();
    expect(clicks).toEqual(['biology-notes-cells-page-1.jpg', 'biology-notes-cells-page-2.png']);
    spy.mockRestore();
  });
});

describe('ExportPage HTML export', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('posts the validated draft and downloads <slug>.html', async () => {
    const user = userEvent.setup();
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download);
    });
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      await gate;
      return new Response('<!DOCTYPE html><title>x</title>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    renderApp('/export', {
      initialState: { studyData: { ...sampleStudyData, title: '  Biology Notes: Cells  ' } },
    });
    await user.click(screen.getByRole('radio', { name: /Interactive study site/ }));
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    expect(screen.getByRole('button', { name: 'Generating…' })).toBeDisabled();
    expect(screen.getByText('Making your study site…')).toBeInTheDocument();
    release();
    expect(
      await screen.findByText(/Downloaded biology-notes-cells\.html\. Open it in any browser/),
    ).toBeInTheDocument();
    expect(downloads).toEqual(['biology-notes-cells.html']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/export/html');
    expect(init?.method).toBe('POST');
    const body = JSON.parse(String(init?.body)) as { title: string };
    expect(body.title).toBe('Biology Notes: Cells'); // trimmed by prepareExportData
    expect(screen.getByRole('button', { name: 'Generate' })).toBeEnabled();
    expect(screen.queryByTestId('rename-help')).not.toBeInTheDocument();
  });

  it('generates notes.jpg by default and explains how to rename it', async () => {
    const user = userEvent.setup();
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download);
    });
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      await gate;
      return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    renderApp('/export', { initialState: { studyData: sampleStudyData } });
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    expect(screen.getByText('Making your notes.jpg…')).toBeInTheDocument();
    expect(screen.queryByTestId('rename-help')).not.toBeInTheDocument();
    release();
    expect(await screen.findByText('Downloaded biology-notes-cells.jpg.')).toBeInTheDocument();
    expect(downloads).toEqual(['biology-notes-cells.jpg']);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/export/jpg');
    expect(JSON.parse(String(init?.body))).toMatchObject({ title: sampleStudyData.title });
    const help = screen.getByTestId('rename-help');
    for (const ext of ['html', 'pdf', 'zip']) {
      expect(help).toHaveTextContent(`biology-notes-cells.${ext}`);
    }
    expect(help).toHaveTextContent(/File name extensions/);
    expect(help).toHaveTextContent(/View › Show › File name extensions/);
    expect(help).toHaveTextContent(/Show All Extensions/);
    expect(help).toHaveTextContent(/Download the\s+\.html, \.pdf or \.zip on its own/);
  });

  it.each([
    ['windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0, /Windows hides file endings/],
    ['ios', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5, /Show All Extensions/],
    ['mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0, /Name & Extension/],
    ['android', 'Mozilla/5.0 (Linux; Android 14; Pixel 8)', 5, /may not let you change/],
  ])('shows the %s rename steps first', async (platform, userAgent, touch, text) => {
    vi.stubGlobal(
      'navigator',
      Object.create(navigator, {
        userAgent: { value: userAgent },
        maxTouchPoints: { value: touch },
      }) as Navigator,
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array([0xff, 0xd8]), { status: 200 })),
    );
    const user = userEvent.setup();
    renderApp('/export', { initialState: { studyData: sampleStudyData } });
    expect(screen.getByTestId('rename-hint')).toHaveTextContent(
      platform === 'android' ? /single formats/ : /Turn on file name extensions first/,
    );
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    const steps = await screen.findByTestId('rename-steps');
    expect(steps).toHaveAttribute('data-platform', platform);
    expect(steps).toHaveTextContent(text);
    expect(screen.queryByTestId('ios-note')).not.toBeInTheDocument();
  });

  it('sends the uploaded files as originals inside notes.jpg (multipart)', async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(new Uint8Array([0xff, 0xd8]), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const files = [makeItem('IMG_1.JPG'), makeItem('b.png', 'image/png')];
    renderApp('/export', { initialState: { studyData: sampleStudyData, files } });
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    expect(
      await screen.findByText(
        'Downloaded biology-notes-cells.jpg with your 2 original files inside.',
      ),
    ).toBeInTheDocument();
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/export/jpg');
    const body = fetchMock.mock.calls[0]![1]!.body as FormData;
    expect((body.getAll('originals') as File[]).map((f) => f.name)).toEqual(['IMG_1.JPG', 'b.png']);
  });

  it('packs light copies of photos into notes.jpg; PDFs go unchanged', async () => {
    setShrinkRunnerForTests(async () => ({
      blob: new Blob([new Uint8Array(700)], { type: 'image/jpeg' }),
      width: 1500,
      height: 2000,
    }));
    try {
      const user = userEvent.setup();
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const fetchMock = vi.fn(
        async (_input: RequestInfo | URL, _init?: RequestInit) =>
          new Response(new Uint8Array([0xff, 0xd8]), { status: 200 }),
      );
      vi.stubGlobal('fetch', fetchMock);
      const files = [
        makeItem('IMG_2.JPG', 'image/jpeg', 12 * 1024 * 1024),
        makeItem('c.pdf', 'application/pdf'),
      ];
      renderApp('/export', { initialState: { studyData: sampleStudyData, files } });
      await user.click(screen.getByRole('button', { name: 'Generate' }));
      await screen.findByText(/Downloaded biology-notes-cells\.jpg/);
      const body = fetchMock.mock.calls[0]![1]!.body as FormData;
      expect(
        (body.getAll('originals') as File[]).map((f) => [
          f.name,
          f.name.endsWith('.pdf') ? 'pdf' : f.size,
        ]),
      ).toEqual([
        ['IMG_2.jpg', 700],
        ['c.pdf', 'pdf'],
      ]);
    } finally {
      setShrinkRunnerForTests(null);
    }
  });

  it('shows a friendly error when the server rejects the data', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: 'VALIDATION_ERROR', message: 'bad' } }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
    renderApp('/export', { initialState: { studyData: sampleStudyData } });
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Go back to review/);
    expect(screen.getByRole('button', { name: 'Generate' })).toBeEnabled();
  });

  it('shows a network error when the server can’t be reached', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    renderApp('/export', { initialState: { studyData: sampleStudyData } });
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t reach the server/);
  });

  it.each([
    ['pdf', /Printable reviewer/, 'application/pdf', /Making your reviewer/, /Print it or read it/],
    [
      'docx',
      /Word document/,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      /Making your Word document/,
      /Open it in Word/,
    ],
    ['zip', /Complete package/, 'application/zip', /Packing your files/, /Unzip it/],
  ] as const)('generates %s through the same flow', async (format, name, type, busy, done) => {
    const user = userEvent.setup();
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download);
    });
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      await gate;
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'Content-Type': type },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    renderApp('/export', { initialState: { studyData: sampleStudyData } });
    await user.click(screen.getByRole('radio', { name }));
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    expect(screen.getByRole('button', { name: 'Generating…' })).toBeDisabled();
    expect(screen.getByText(busy)).toBeInTheDocument();
    release();
    expect(await screen.findByText(done)).toBeInTheDocument();
    expect(downloads).toEqual([`biology-notes-cells.${format}`]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`/api/export/${format}`);
    expect(JSON.parse(String(init?.body))).toMatchObject({ title: sampleStudyData.title });
  });

  it('sends the uploaded files as originals in the package (multipart)', async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(new Uint8Array([0x50, 0x4b]), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const files = [makeItem('IMG_1.JPG'), makeItem('doc.pdf', 'application/pdf')];
    renderApp('/export', { initialState: { studyData: sampleStudyData, files } });
    await user.click(screen.getByRole('radio', { name: /Complete package/ }));
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    expect(
      await screen.findByText(/Downloaded biology-notes-cells\.zip with your 2 original files/),
    ).toBeInTheDocument();
    const body = fetchMock.mock.calls[0]![1]!.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(JSON.parse(String(body.get('data')))).toMatchObject({ title: sampleStudyData.title });
    expect((body.getAll('originals') as File[]).map((f) => f.name)).toEqual([
      'IMG_1.JPG',
      'doc.pdf',
    ]);
  });

  it('keeps notes.jpg and HTML blocked while fields are empty', () => {
    renderApp('/export', {
      initialState: {
        studyData: { ...sampleStudyData, flashcards: [{ id: 'f1', front: '', back: 'x' }] },
      },
    });
    expect(screen.getByRole('radio', { name: /Interactive study site/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /notes\.jpg/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled();
  });
});

describe('ExportPage with an edited draft', () => {
  it('uses the edited title and blocks study formats while fields are empty', async () => {
    const user = userEvent.setup();
    renderApp('/export', {
      initialState: {
        studyData: {
          ...sampleStudyData,
          title: 'Cells — edited',
          flashcards: [{ id: 'f1', front: '', back: 'Mitochondrion' }],
        },
      },
    });
    expect(screen.getByText(/“Cells — edited”/)).toBeInTheDocument();
    expect(screen.getByText('Some fields are empty')).toBeInTheDocument();
    expect(screen.getAllByText('Fill in the empty fields first')).toHaveLength(5);
    const link = screen.getByRole('link', { name: 'Flashcard 1: front is empty' });
    expect(link).toHaveAttribute('href', '/review?section=flashcards&focus=edit-card-f1-front');
    await user.click(link);
    expect(screen.getByTestId('location')).toHaveTextContent('/review');
    expect(screen.getByLabelText('Front')).toHaveFocus();
    expect(screen.getByText('Front can’t be empty.')).toBeInTheDocument();
  });

  it('shows no issue block for a complete draft', () => {
    renderApp('/export', { initialState: { studyData: sampleStudyData } });
    expect(screen.queryByText('Some fields are empty')).not.toBeInTheDocument();
  });
});

describe('ExportPage status, retry and cancel', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('retries after a network error and marks the format "Saved <filename>"', async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => {
        throw new TypeError('Failed to fetch');
      })
      .mockImplementationOnce(
        async () => new Response(new Uint8Array([0xff, 0xd8]), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);
    renderApp('/export', { initialState: { studyData: sampleStudyData } });
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Couldn’t reach the server/);
    expect(alert).toHaveTextContent('Your notes are unchanged.');
    expect(screen.getByTestId('format-status-jpg')).toHaveTextContent('Not made');

    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Downloaded biology-notes-cells.jpg.')).toBeInTheDocument();
    expect(screen.getByTestId('format-status-jpg')).toHaveTextContent(
      'Saved biology-notes-cells.jpg',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('can cancel a running export; nothing is downloaded', async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      ),
    );
    renderApp('/export', { initialState: { studyData: sampleStudyData } });
    await user.click(screen.getByRole('radio', { name: /Printable reviewer/ }));
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    expect(screen.getByTestId('format-status-pdf')).toHaveTextContent('Making…');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Cancelled. Nothing was downloaded.')).toBeInTheDocument();
    expect(screen.getByTestId('format-status-pdf')).toHaveTextContent('Cancelled');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate' })).toBeEnabled();
    expect(click).not.toHaveBeenCalled();
  });

  it('says photos only last until a reload when this browser can’t store them', () => {
    renderApp('/export', {
      initialState: { studyData: sampleStudyData, files: [makeItem('a.jpg')] },
    });
    // jsdom has no IndexedDB, so originalsSave is 'unavailable'.
    expect(screen.getAllByText(/only kept until this page is reloaded/)).toHaveLength(2);
    expect(screen.getByRole('radio', { name: /Original images/ })).toBeEnabled();
  });
});
