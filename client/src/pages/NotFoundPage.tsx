import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router';
import { textLink } from '../components/ui';

export function NotFoundPage() {
  return (
    <section className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center pb-24 text-center">
      <h1 className="font-serif text-title font-normal">Page not found</h1>
      <p className="mt-2 text-ui text-ink-muted">
        That address doesn’t lead anywhere in notes.jpg.
      </p>
      <div className="mt-6">
        <Link to="/" className={textLink}>
          <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
          Back to home
        </Link>
      </div>
    </section>
  );
}
