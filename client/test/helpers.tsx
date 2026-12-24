import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { App } from '../src/App';
import { createId, detectKind, type UploadItem } from '../src/lib/files';
import type { SessionState } from '../src/state/reducer';
import { SessionProvider } from '../src/state/SessionProvider';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

/** Every `/api/queue` request gets its turn at once; everything else goes to `fetchImpl`. */
export function withFreeLine(fetchImpl: typeof fetch): typeof fetch {
  return (input, init) =>
    String(input).startsWith('/api/queue')
      ? Promise.resolve(jsonResponse(200, { id: 'place', state: 'ready' }))
      : fetchImpl(input, init);
}

export function renderApp(
  path: string,
  {
    initialState,
    fetchImpl,
    draftDebounceMs,
    answersQueue = false,
  }: {
    initialState?: Partial<SessionState>;
    fetchImpl?: typeof fetch;
    draftDebounceMs?: number;
    /** `fetchImpl` also plays the waiting line (default: it is always free). */
    answersQueue?: boolean;
  } = {},
) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider
        initialState={initialState}
        loadConfig={false}
        fetchImpl={fetchImpl && !answersQueue ? withFreeLine(fetchImpl) : fetchImpl}
        draftDebounceMs={draftDebounceMs}
      >
        <App />
        <Routes>
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

/**
 * A small File that reports `size`. Its bytes spell `name:lastModified`, so two test files
 * only look alike to the content check (lib/fingerprint.ts) when name and date match too.
 */
export function makeFile(name: string, type: string, size = 1024, lastModified = 1): File {
  const bytes =
    size === 0 ? new Uint8Array(0) : new TextEncoder().encode(`${name}:${lastModified}`);
  const file = new File([bytes], name, { type, lastModified });
  if (size !== file.size) Object.defineProperty(file, 'size', { value: size });
  return file;
}

export function makeItem(name: string, type = 'image/jpeg', size = 2048): UploadItem {
  const file = makeFile(name, type, size);
  return { id: createId(), file, kind: detectKind(file)!, url: `blob:test/${name}` };
}

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
