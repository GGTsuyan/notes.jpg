import { ArrowLeft, ExternalLink } from 'lucide-react';
import { Link, NavLink } from 'react-router';
import ownerPhoto from '../assets/gabriel-suyan.jpg';
import { secondaryButton, textLink } from '../components/ui';

/** The owner's introduction. Edit the text here; the photo lives in src/assets/. */
const OWNER = {
  heading: 'Who’s behind this',
  name: 'Gabriel Suyan',
  hiBefore: 'Hi, I’m ',
  hiAfter: ', a fresh Computer Science graduate from the Philippines.',
  why: 'I made notes.jpg so students can turn the notes they already have into something they can study from: a summary, flashcards, a quiz and a mind map, all in one file.',
  sayHi: 'Say hi, or follow along as it grows:',
  instagramLabel: 'Instagram @gabsuyann',
  instagramUrl: 'https://www.instagram.com/gabsuyann',
  photoAlt: 'Gabriel Suyan in a graduation cap and gown',
};

export type AboutTab = 'good' | 'privacy' | 'maker';

const TABS: { id: AboutTab; label: string; to: string }[] = [
  { id: 'good', label: 'Good to know', to: '/about' },
  { id: 'privacy', label: 'Your privacy', to: '/about/privacy' },
  { id: 'maker', label: 'Who’s behind this', to: '/about/maker' },
];

/** About: three short pages (limits, privacy, the maker). Full versions: docs/PRIVACY.md and docs/LIMITATIONS.md. */
export function AboutPage({ tab = 'good' }: { tab?: AboutTab }) {
  return (
    <article
      className="mx-auto w-full max-w-2xl flex-1 pt-4 pb-20 sm:pt-8"
      data-testid="about-page"
    >
      <h1 className="text-title font-semibold">About</h1>

      <nav aria-label="About" className="mt-6">
        <ul className="flex flex-wrap gap-2">
          {TABS.map((t) => (
            <li key={t.id}>
              <NavLink
                to={t.to}
                end
                className={({ isActive }) =>
                  `inline-flex h-11 items-center rounded-full border px-4 text-ui whitespace-nowrap transition-colors duration-150 ${
                    isActive
                      ? 'border-ink bg-ink font-medium text-paper'
                      : 'border-line bg-surface text-ink-muted hover:text-ink'
                  }`
                }
              >
                {t.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      {tab === 'good' ? (
        <div>
          <h2 className="mt-10 text-heading font-semibold">Good to know</h2>
          <ul className="mt-4 list-disc space-y-3 pl-5 text-body text-ink-muted marker:text-faint">
            <li>Reading handwriting can go wrong. Check the text before you study from it.</li>
            <li>Your draft is kept only in this browser. Export a file to keep it.</li>
            <li>There is a daily limit on reading notes. If it is reached, try again tomorrow.</li>
            <li>
              Chat apps shrink photos and remove the hidden study layers inside a notes.jpg. Send it
              as a file or document, not as a photo.
            </li>
            <li>
              Chinese, Japanese, Korean and emoji characters don’t appear in the PDF. Use another
              format for those.
            </li>
          </ul>
        </div>
      ) : null}
      {tab === 'privacy' ? (
        <div>
          <h2 className="mt-10 text-heading font-semibold">Where your notes go</h2>
          <ul className="mt-4 list-disc space-y-3 pl-5 text-body text-ink-muted marker:text-faint">
            <li>
              To read your notes, the photos or PDFs you upload are sent to Google’s Gemini API. On
              Google’s free tier, Google’s terms say submitted content may be used to improve its
              products and may be read by human reviewers. Google advises not to submit sensitive,
              confidential or personal information to free services. Please don’t upload documents
              like that.
            </li>
            <li>
              If Gemini can’t answer, your photos may instead be sent to Cloudflare’s Workers AI
              service to be read. Cloudflare says it does not use this content for training. If that
              fails too, the notes are read on our own server and nothing is sent elsewhere.
            </li>
            <li>
              notes.jpg itself does not store your notes or files: they are processed in memory and
              your draft stays in your own browser. The hosting service may still keep ordinary
              server logs.
            </li>
            <li>
              Making a file (PDF, Word, notes.jpg…) and reopening a notes.jpg happen on our server
              alone: nothing is sent to Google or Cloudflare.
            </li>
          </ul>
        </div>
      ) : null}
      {tab === 'maker' ? (
        <div>
          <section aria-labelledby="who-heading" className="mt-10">
            <h2 id="who-heading" className="text-heading font-semibold">
              {OWNER.heading}
            </h2>
            <div className="mt-5 flex flex-col gap-5 sm:flex-row sm:items-start sm:gap-6">
              <img
                src={ownerPhoto}
                alt={OWNER.photoAlt}
                width={480}
                height={640}
                loading="lazy"
                className="h-auto w-28 shrink-0 rounded-md border border-line object-cover"
              />
              <div className="min-w-0 space-y-3 text-body text-ink-muted">
                <p>
                  {OWNER.hiBefore}
                  <strong className="font-semibold text-ink">{OWNER.name}</strong>
                  {OWNER.hiAfter}
                </p>
                <p>{OWNER.why}</p>
                <div className="border-t border-line pt-4">
                  <p className="text-ui text-faint">{OWNER.sayHi}</p>
                  <a
                    href={OWNER.instagramUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${OWNER.instagramLabel} (opens in a new tab)`}
                    className={`${secondaryButton} mt-3`}
                  >
                    {OWNER.instagramLabel}
                    <ExternalLink size={16} strokeWidth={1.75} aria-hidden="true" />
                  </a>
                </div>
              </div>
            </div>
          </section>
        </div>
      ) : null}

      <div className="mt-12">
        <Link to="/" className={textLink}>
          <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
          Back to home
        </Link>
      </div>
    </article>
  );
}
