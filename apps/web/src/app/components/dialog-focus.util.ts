/**
 * Keyboard focus helpers shared by the modal layers (document-tool picker,
 * confirm dialog, image lightbox, login overlay and the
 * mobile drawer): their focusable controls, the Tab / Shift+Tab trap, and
 * handing focus back to the control that opened them.
 *
 * Plain DOM functions (no DI), called from the document keydown listeners
 * and after-render hooks of those components.
 */

const FOCUSABLE_SELECTOR =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Enabled focusable descendants of `root`, in tab (DOM) order. */
export function focusableWithin(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled'),
  );
}

/**
 * Focus trap for a keydown inside a modal: Tab from the last control wraps
 * to the first, Shift+Tab from the first wraps to the last, and a Tab while
 * focus is outside `root` pulls it back in. Other keys are left alone.
 */
export function trapTabKey(event: KeyboardEvent, root: HTMLElement): void {
  if (event.key !== 'Tab') {
    return;
  }
  const focusables = focusableWithin(root);
  if (focusables.length === 0) {
    return;
  }
  const first = focusables[0]!;
  const last = focusables[focusables.length - 1]!;
  const active = root.ownerDocument.activeElement;
  const inside = !!active && root.contains(active);
  if (event.shiftKey && (!inside || active === first)) {
    event.preventDefault();
    focusFirstTaker([...focusables].reverse());
  } else if (!event.shiftKey && (!inside || active === last)) {
    event.preventDefault();
    focusFirstTaker(focusables);
  }
}

/**
 * Focuses the first of `candidates` that takes focus. A control that is not
 * rendered (display: none on it or an ancestor) or not visible (visibility:
 * hidden) refuses it, and the next one gets its turn. Controls that are
 * only hidden from view, such as a sidebar row's clipped icons, do take it.
 */
function focusFirstTaker(candidates: HTMLElement[]): void {
  for (const el of candidates) {
    el.focus();
    if (el.ownerDocument.activeElement === el) {
      return;
    }
  }
}

/** The element that has focus right now, as the control to return to later. */
export function currentFocus(doc: Document): HTMLElement | null {
  const active = doc.activeElement;
  return active instanceof HTMLElement && active !== doc.body ? active : null;
}

/**
 * Returns focus to `target` (the control that opened a dialog) once the
 * dialog closes, but only while focus is still inside the dialog `root` or
 * was dropped on the body: a user who already moved on keeps their focus.
 */
export function restoreFocus(target: HTMLElement | null, root: HTMLElement): void {
  if (!target || !target.isConnected) {
    return;
  }
  const doc = root.ownerDocument;
  const active = doc.activeElement;
  if (active && active !== doc.body && !root.contains(active)) {
    return;
  }
  target.focus();
}
