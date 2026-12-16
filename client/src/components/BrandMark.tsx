/** The notes.jpg wordmark with a small folded-page mark. */
export function BrandMark() {
  return (
    <span className="inline-flex items-center gap-2 text-ink">
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <path
          d="M4.5 1.75h6.25L15.25 6.25V14.5a1.75 1.75 0 0 1-1.75 1.75h-9A1.75 1.75 0 0 1 2.75 14.5V3.5A1.75 1.75 0 0 1 4.5 1.75Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path d="M10.5 2v3.5a.75.75 0 0 0 .75.75h3.75" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M5.75 10h6.5M5.75 12.75h4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
      <span className="inline-flex items-baseline text-heading leading-none">
        <span className="font-semibold tracking-[-0.025em]">notes</span>
        <span className="font-mono text-[0.9em] font-medium tracking-[-0.04em] text-ink-subtle">
          <span className="-mx-[0.1em]">.</span>jpg
        </span>
      </span>
    </span>
  );
}
