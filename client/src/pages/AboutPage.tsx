import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router';
import { textLink } from '../components/ui';

/** Short privacy + limitations page. Full versions: docs/PRIVACY.md and docs/LIMITATIONS.md. */
export function AboutPage() {
  return (
    <article
      className="mx-auto w-full max-w-2xl flex-1 pt-4 pb-20 sm:pt-8"
      data-testid="about-page"
    >
      <h1 className="text-title font-semibold">Privacy and limits</h1>

      <h2 className="mt-10 text-heading font-semibold">Where your notes go</h2>
      <ul className="mt-4 list-disc space-y-3 pl-5 text-body text-ink-muted marker:text-faint">
        <li>
          To read your notes, the photos or PDFs you upload are sent to Google’s Gemini API. On
          Google’s free tier, Google’s terms say submitted content may be used to improve its
          products and may be read by human reviewers. Google advises not to submit sensitive,
          confidential or personal information to free services. Please don’t upload documents like
          that.
        </li>
        <li>
          If Gemini can’t answer, your photos may instead be read by an open model on Cloudflare
          Workers AI. Cloudflare says it does not use this content to train AI models. If that fails
          too, the notes are read on our own server without AI.
        </li>
        <li>
          notes.jpg itself does not store your notes or files: they are processed in memory and your
          draft stays in your own browser. The hosting service may still keep ordinary server logs.
        </li>
        <li>
          Making a file (PDF, Word, notes.jpg…) and reopening a notes.jpg does not use the AI at
          all.
        </li>
      </ul>

      <h2 className="mt-10 text-heading font-semibold">Good to know</h2>
      <ul className="mt-4 list-disc space-y-3 pl-5 text-body text-ink-muted marker:text-faint">
        <li>
          The free service can be asleep: the first visit after a quiet period may take a minute.
        </li>
        <li>
          There is a daily limit on how many times notes can be read. If it is reached, try again
          tomorrow.
        </li>
        <li>
          Handwriting is read by AI and can contain mistakes. Check the text before you study from
          it.
        </li>
        <li>
          Chat apps shrink photos and remove the hidden study layers inside a notes.jpg. Send it as
          a file or document, not as a photo.
        </li>
        <li>
          Chinese, Japanese, Korean and emoji characters do not appear in the PDF (they are in the
          other formats).
        </li>
      </ul>

      <div className="mt-12">
        <Link to="/" className={textLink}>
          <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
          Back to home
        </Link>
      </div>
    </article>
  );
}
