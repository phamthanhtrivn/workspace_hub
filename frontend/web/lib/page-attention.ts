/** True when the user cannot currently see this page: hidden tab or a window without focus. */
export function isUserAwayFromPage(): boolean {
  if (typeof document === "undefined") return false;
  return document.visibilityState === "hidden" || !document.hasFocus();
}
