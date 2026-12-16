/** Shared class names. Kept as plain strings so Tailwind can see them. */

const base =
  'inline-flex items-center justify-center gap-2 rounded-md text-[15px] font-medium transition-colors duration-150 disabled:cursor-not-allowed select-none';

export const primaryButton = `${base} h-11 px-5 bg-ink text-paper hover:bg-[#2a2a28] active:bg-black disabled:bg-[#d9d8d3] disabled:text-ink-subtle`;

export const secondaryButton = `${base} h-11 px-5 border border-line bg-transparent text-ink hover:bg-black/[0.035] hover:border-[#d6d5d0] disabled:text-ink-subtle disabled:hover:bg-transparent`;

export const iconButton =
  'inline-flex size-9 items-center justify-center rounded-md text-ink-muted transition-colors duration-150 hover:bg-black/[0.05] hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent';

export const textLink =
  'inline-flex items-center gap-1.5 text-[14px] text-ink-muted underline-offset-4 transition-colors hover:text-ink hover:underline';

export const ICON_STROKE = 1.75;
