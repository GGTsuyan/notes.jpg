import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * Runs file additions one after another, each checked against the files there are by then.
 * The duplicate check is async (lib/fingerprint.ts), so without this two quick picks or drops
 * would both be checked against the same list and could add the same photo twice, or go over
 * the file limit.
 *
 * `current` is the list the page shows now. A job gets the files to check against and returns
 * the files it added; they count for the next job even before React has re-rendered.
 */
export function useSerialAdd(current: readonly File[]) {
  const filesRef = useRef(current);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  useLayoutEffect(() => {
    filesRef.current = current;
  });
  return useCallback((job: (existing: readonly File[]) => Promise<readonly File[]>) => {
    const run = chainRef.current.then(async () => {
      const added = await job(filesRef.current);
      if (added.length > 0) filesRef.current = [...filesRef.current, ...added];
    });
    chainRef.current = run.catch(() => undefined);
    return run;
  }, []);
}
