/**
 * Shared class names. The rules live in index.css (`@layer components`); these constants keep call
 * sites short and let Tailwind see the strings. Sizes: default 44px high, `smallButton` 36px.
 */

export const primaryButton = 'btn btn-primary';
export const secondaryButton = 'btn btn-secondary';
export const ghostButton = 'btn btn-ghost';
export const dangerButton = 'btn btn-danger';
export const smallSecondaryButton = 'btn btn-secondary btn-sm';
export const smallGhostButton = 'btn btn-ghost btn-sm';
export const iconButton = 'btn-icon';
export const textLink = 'link';

/** Lucide stroke width used by every icon so they read as one family. */
export const ICON_STROKE = 1.75;
