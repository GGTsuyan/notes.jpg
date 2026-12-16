import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router';
import { textLink } from '../components/ui';

export function NotFoundPage() {
  return (
    <section className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center pb-24 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <div className="mt-3">
        <Link to="/" className={textLink}>
          <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
          Back to home
        </Link>
      </div>
    </section>
  );
}
