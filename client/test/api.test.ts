import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  exportStudyFile,
  fetchClientConfig,
  importStudyFile,
  processNotes,
} from '../src/lib/api';
import { sampleStudyData } from './fixtures/studyData';
import { jsonResponse, makeFile, withFreeLine } from './helpers';

const files = [makeFile('a.jpg', 'image/jpeg'), makeFile('b.pdf', 'application/pdf')];

async function failWith(response: Response | Error) {
  const fetchImpl = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response.clone(); // a lost turn is tried again
  });
  try {
    await processNotes(files, { fetchImpl: withFreeLine(fetchImpl as unknown as typeof fetch) });
  } catch (err) {
    return err as ApiError;
  }
  throw new Error('expected processNotes to reject');
}

const errorBody = (code: string, message = 'server says no') => ({ error: { code, message } });

describe('processNotes', () => {
  it('POSTs multipart field "files" in page order and returns validated StudyData', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) =>
      jsonResponse(200, { data: sampleStudyData }),
    );
    const phases: string[] = [];
    const data = await processNotes(files, {
      fetchImpl: withFreeLine(fetchImpl as unknown as typeof fetch),
      onPhase: (p) => phases.push(p),
    });
    expect(data.title).toBe('Biology Notes: Cells');
    expect(phases).toEqual(['uploading', 'processing']);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('/api/process');
    expect(init.method).toBe('POST');
    const body = init.body as FormData;
    expect(body.getAll('files').map((f) => (f as File).name)).toEqual(['a.jpg', 'b.pdf']);
  });

  it.each([
    [503, 'AI_NOT_CONFIGURED', /isn’t set up on this server yet/, true],
    [429, 'RATE_LIMITED', /Too many requests/, true],
    [429, 'QUOTA_EXCEEDED', /free processing limit/, true],
    [400, 'VALIDATION_ERROR', /Some files couldn’t be accepted: server says no/, false],
    [413, 'PAYLOAD_TOO_LARGE', /^The upload is too large: server says no$/, false],
    [415, 'UNSUPPORTED_MEDIA_TYPE', /^server says no Only JPG, PNG and PDF/, false],
    [502, 'AI_ERROR', /^server says no$/, true],
  ])('maps %i %s to a friendly message', async (status, code, message, retryable) => {
    const err = await failWith(jsonResponse(status, errorBody(code)));
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe(code);
    expect(err.status).toBe(status);
    expect(err.message).toMatch(message);
    expect(err.retryable).toBe(retryable);
  });

  it.each([
    [413, 'PAYLOAD_TOO_LARGE', /Remove some pages/],
    [415, 'UNSUPPORTED_MEDIA_TYPE', /isn’t a supported JPG, PNG or PDF/],
    [502, 'AI_ERROR', /couldn’t be read this time/],
  ])(
    'falls back to a default message for %i %s without a server message',
    async (status, code, message) => {
      const err = await failWith(jsonResponse(status, { error: { code, message: '' } }));
      expect(err.message).toMatch(message);
    },
  );

  it('maps a 404 (endpoint not there yet) honestly', async () => {
    const err = await failWith(jsonResponse(404, errorBody('NOT_FOUND', 'Route not found')));
    expect(err.code).toBe('NOT_FOUND');
    expect(err.message).toBe('Note processing isn’t available on this server yet.');
  });

  it('falls back on the status when the body is not JSON', async () => {
    const err = await failWith(new Response('<html>Too Many</html>', { status: 429 }));
    expect(err.code).toBe('RATE_LIMITED');
    const err500 = await failWith(new Response('oops', { status: 500 }));
    expect(err500.message).toMatch(/Something went wrong on the server/);
  });

  it('maps network failures', async () => {
    const err = await failWith(new TypeError('Failed to fetch'));
    expect(err.code).toBe('NETWORK_ERROR');
    expect(err.status).toBe(0);
    expect(err.message).toMatch(/Couldn’t reach the server/);
  });

  it('says so when the browser is offline', async () => {
    const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      const err = await failWith(new TypeError('Failed to fetch'));
      expect(err.code).toBe('NETWORK_ERROR');
      expect(err.message).toMatch(/You’re offline/);
    } finally {
      spy.mockRestore();
    }
  });

  it.each([
    [503, 'SERVER_BUSY', /busy with other requests/],
    [503, undefined, /temporarily unavailable/],
    [502, undefined, /temporarily unavailable/],
    [500, 'INTERNAL_ERROR', /Something went wrong on the server/],
  ])('maps %i %s (busy / 5xx) to retryable copy', async (status, code, message) => {
    const res = code
      ? jsonResponse(status, errorBody(code))
      : new Response('<html>Bad gateway</html>', { status });
    const err = await failWith(res);
    expect(err.message).toMatch(message);
    expect(err.retryable).toBe(true);
    expect(err.message).not.toMatch(/<html>/);
  });

  it('rejects a 200 response that is not valid StudyData', async () => {
    const err = await failWith(jsonResponse(200, { data: { title: 'nope' } }));
    expect(err.code).toBe('INVALID_RESPONSE');
  });

  it('reports cancellation as ABORTED', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn(async () => {
      controller.abort();
      throw new DOMException('aborted', 'AbortError');
    });
    await expect(
      processNotes(files, {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: 'ABORTED' });
  });
});

describe('fetchClientConfig', () => {
  it('returns parsed config or null', async () => {
    const good = {
      aiConfigured: false,
      limits: { maxFiles: 3, maxFileBytes: 100, acceptedTypes: [] },
    };
    expect(
      await fetchClientConfig((async () => jsonResponse(200, good)) as unknown as typeof fetch),
    ).toEqual(good);
    expect(
      await fetchClientConfig((async () =>
        jsonResponse(200, { nope: 1 })) as unknown as typeof fetch),
    ).toBeNull();
    expect(
      await fetchClientConfig((async () => {
        throw new TypeError('offline');
      }) as unknown as typeof fetch),
    ).toBeNull();
  });
});

describe('exportStudyFile', () => {
  const run = async (response: Response | Error) => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      if (response instanceof Error) throw response;
      return response;
    });
    try {
      const blob = await exportStudyFile('html', sampleStudyData, { fetchImpl });
      return { blob, fetchImpl };
    } catch (err) {
      return { error: err as ApiError, fetchImpl };
    }
  };

  it('POSTs JSON StudyData and resolves with the file', async () => {
    const { blob, fetchImpl } = await run(
      new Response('<!DOCTYPE html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    );
    expect(await blob!.text()).toBe('<!DOCTYPE html>');
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('/api/export/html');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual(sampleStudyData);
  });

  it('sends multipart for zip/jpg with originals, JSON otherwise', async () => {
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('PK', { status: 200 }),
    );
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'a.jpg', { type: 'image/jpeg' });
    await exportStudyFile('zip', sampleStudyData, { fetchImpl, originals: [file] });
    const multipart = fetchImpl.mock.calls[0]![1]!;
    expect(fetchImpl.mock.calls[0]![0]).toBe('/api/export/zip');
    expect(multipart.body).toBeInstanceOf(FormData);
    expect(multipart.headers).toBeUndefined(); // browser sets the boundary
    expect(JSON.parse(String((multipart.body as FormData).get('data')))).toEqual(sampleStudyData);
    expect((multipart.body as FormData).getAll('originals')).toHaveLength(1);

    await exportStudyFile('zip', sampleStudyData, { fetchImpl });
    expect(typeof fetchImpl.mock.calls[1]![1]!.body).toBe('string');
    await exportStudyFile('pdf', sampleStudyData, { fetchImpl, originals: [file] });
    expect(fetchImpl.mock.calls[2]![0]).toBe('/api/export/pdf');
    expect(typeof fetchImpl.mock.calls[2]![1]!.body).toBe('string'); // originals only go in the zip
    await exportStudyFile('jpg', sampleStudyData, { fetchImpl, originals: [file] });
    expect(fetchImpl.mock.calls[3]![0]).toBe('/api/export/jpg');
    expect(fetchImpl.mock.calls[3]![1]!.body).toBeInstanceOf(FormData);
  });

  it('maps errors to export-specific messages', async () => {
    const v = await run(jsonResponse(400, { error: { code: 'VALIDATION_ERROR', message: 'x' } }));
    expect(v.error).toMatchObject({ code: 'VALIDATION_ERROR', retryable: false });
    expect(v.error!.message).toMatch(/Go back to review/);
    const big = await run(
      jsonResponse(413, { error: { code: 'PAYLOAD_TOO_LARGE', message: 'x' } }),
    );
    expect(big.error!.message).toMatch(/too large to export/);
    const media = await run(
      jsonResponse(415, { error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'x' } }),
    );
    expect(media.error!.message).toMatch(/original files/);
    const limited = await run(jsonResponse(429, { error: { code: 'RATE_LIMITED', message: 'x' } }));
    expect(limited.error!.code).toBe('RATE_LIMITED');
    const server = await run(new Response('oops', { status: 500 }));
    expect(server.error).toMatchObject({ code: 'UNKNOWN', retryable: true });
    const offline = await run(new TypeError('Failed to fetch'));
    expect(offline.error!.code).toBe('NETWORK_ERROR');
    const busy = await run(jsonResponse(503, { error: { code: 'SERVER_BUSY', message: 'x' } }));
    expect(busy.error).toMatchObject({ code: 'SERVER_BUSY', retryable: true });
    expect(busy.error!.message).toMatch(/busy/);
    const slow = await run(jsonResponse(503, { error: { code: 'EXPORT_TIMEOUT', message: 'x' } }));
    expect(slow.error!.message).toMatch(/took too long/);
    const gateway = await run(new Response('<html>502</html>', { status: 502 }));
    expect(gateway.error!.message).toMatch(/temporarily unavailable/);
  });
});

describe('importStudyFile error states', () => {
  const file = new File([new Uint8Array([1, 2, 3])], 'notes.jpg', { type: 'image/jpeg' });
  const run = async (response: Response | Error) => {
    const fetchImpl = vi.fn(async () => {
      if (response instanceof Error) throw response;
      return response;
    });
    return importStudyFile(file, { fetchImpl: fetchImpl as unknown as typeof fetch }).then(
      () => null,
      (err: ApiError) => err,
    );
  };

  it.each([
    [413, 'PAYLOAD_TOO_LARGE', /limit/],
    [415, 'UNSUPPORTED_MEDIA_TYPE', /couldn’t be opened this time/],
    [429, 'RATE_LIMITED', /Too many requests/],
    [503, 'SERVER_BUSY', /busy/],
    [500, 'INTERNAL_ERROR', /couldn’t be opened this time/],
  ])('%i %s → friendly message', async (status, code, message) => {
    const err = await run(
      jsonResponse(status, { error: { code, message: 'The file is over the 40 MB limit.' } }),
    );
    expect(err).toBeInstanceOf(ApiError);
    expect(err!.message).toMatch(message);
  });

  it('offline', async () => {
    const err = await run(new TypeError('Failed to fetch'));
    expect(err!.code).toBe('NETWORK_ERROR');
  });
});
