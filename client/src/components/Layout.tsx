import { Link, Outlet, useLocation } from 'react-router';
import { Steps } from './Steps';

const STEP_PATHS = new Set(['/preview', '/review', '/export']);

export function Layout() {
  const { pathname } = useLocation();
  const showSteps = STEP_PATHS.has(pathname);
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3 sm:px-8 sm:py-4">
        <Link to="/" className="text-[15px] font-semibold tracking-tight text-ink">
          notes.jpg
        </Link>
        {showSteps ? <Steps pathname={pathname} /> : null}
      </header>
      <main className="flex flex-1 flex-col px-5 sm:px-8">
        <Outlet />
      </main>
      <footer className="px-5 py-4 text-[12.5px] text-ink-subtle sm:px-8">
        <Link to="/about" className="underline-offset-4 hover:text-ink hover:underline">
          Privacy and limits
        </Link>
      </footer>
    </div>
  );
}
