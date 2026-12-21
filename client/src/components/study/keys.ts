/** Keyboard shortcuts must not fire while the student types in a field. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return !['radio', 'checkbox', 'button', 'submit', 'reset'].includes(target.type);
  }
  return false;
}

/** Elements that already handle Space / Enter themselves (buttons, links, form controls). */
export function handlesActivationKeys(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    isTypingTarget(target) ||
    target.closest('button, a[href], input, select, textarea, [role="button"]') !== null
  );
}

/** True when a key event has a modifier that belongs to the browser / OS, not to us. */
export function hasModifier(e: KeyboardEvent): boolean {
  return e.ctrlKey || e.metaKey || e.altKey;
}
