/** Message bubbles and other plain rows: tint the background. */
export const HIGHLIGHT_BACKGROUND_CLASSES = ["bg-info-soft", "transition-all", "duration-200"];
/** Cards and sections that already have their own background: draw a ring instead. */
export const HIGHLIGHT_RING_CLASSES = ["ring-2", "ring-link", "transition-shadow", "duration-200"];

/**
 * Briefly marks an element the user was sent to (a jumped-to message, a
 * notification's comment) and removes the mark again after `durationMs`.
 */
export function highlightElement(
  element: HTMLElement,
  durationMs: number,
  classes: readonly string[] = HIGHLIGHT_BACKGROUND_CLASSES,
): () => void {
  const [visibleClass] = classes;
  element.classList.add(...classes);
  const timer = window.setTimeout(() => element.classList.remove(visibleClass), durationMs);
  return () => {
    window.clearTimeout(timer);
    element.classList.remove(visibleClass);
  };
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}
