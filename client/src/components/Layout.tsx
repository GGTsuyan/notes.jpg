import { useEffect } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { startWarmup, useServerWaking, wakeConfig } from '../lib/wake';
import { useSession } from '../state/context';
import { BrandMark } from './BrandMark';
import { Steps } from './Steps';

const STEP_PATHS = new Set(['/preview', '/review', '/export']);

export function Layout() {
  const { pathname } = useLocation();
  const { state } = useSession();
  const waking = useServerWaking();
  // Wake a sleeping free server as soon as anyone opens the app.
  useEffect(() => (wakeConfig.warmup ? startWarmup() : undefined), []);
  const showSteps = STEP_PATHS.has(pathname);
  const reachable = {
    '/': true,
    '/preview': state.files.length > 0,
    '/review': state.studyData !== null,
    '/export': state.studyData !== null,
  };
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex h-14 w-full max-w-page items-center justify-between gap-4 px-5 sm:h-16 sm:px-8">
        <Link to="/" className="-ml-1 inline-flex h-11 items-center rounded-md px-1">
          <BrandMark />
        </Link>
        {showSteps ? <Steps pathname={pathname} reachable={reachable} /> : null}
      </header>
      {waking ? (
        <p
          role="status"
          data-testid="waking-note"
          className="mx-auto w-full max-w-page px-5 text-small text-ink-subtle sm:px-8"
        >
          Waking up the free server — this takes about a minute. You can keep going.
        </p>
      ) : null}
      <main className="mx-auto flex w-full max-w-page flex-1 flex-col px-5 sm:px-8">
        <Outlet />
      </main>
      {pathname === '/about' || pathname.startsWith('/about/') ? null : (
        <footer className="mx-auto flex w-full max-w-page items-center px-5 pt-2 pb-6 sm:px-8">
          <Link to="/about" className="link">
            About
          </Link>
        </footer>
      )}
    </div>
  );
}
