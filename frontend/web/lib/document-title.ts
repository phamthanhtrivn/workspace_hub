import { getPageTitle, SITE_NAME } from "./page-metadata";

export const DOCUMENT_TITLE_FLASH_INTERVAL_MS = 1_500;
const alerts = new Map<string, { count: number; message: string }>();
const listeners = new Set<() => void>();
let timerPrefix: string | null = null;
let latestAlertId: string | null = null;
let routeTitleOverride: { pathname: string; title: string } | null = null;

function normalizePathname(pathname: string): string {
  return pathname.replace(/\/$/, "") || "/";
}

export function refreshDocumentTitle(): void {
  listeners.forEach((listener) => listener());
}

export function subscribeDocumentTitle(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setRouteDocumentTitle(pathname: string, title: string | null): void {
  const normalizedPath = normalizePathname(pathname);
  const trimmed = title?.trim() ?? "";
  if (!trimmed) {
    if (routeTitleOverride?.pathname === normalizedPath) {
      routeTitleOverride = null;
      refreshDocumentTitle();
    }
    return;
  }
  if (
    routeTitleOverride?.pathname === normalizedPath &&
    routeTitleOverride.title === trimmed
  ) {
    return;
  }
  routeTitleOverride = { pathname: normalizedPath, title: trimmed };
  refreshDocumentTitle();
}

export function setPomodoroTitlePrefix(prefix: string | null): void {
  if (timerPrefix === prefix) return;
  timerPrefix = prefix;
  refreshDocumentTitle();
}

export function incrementDocumentTitleAlert(id: string, message: string): void {
  alerts.set(id, { count: (alerts.get(id)?.count ?? 0) + 1, message });
  latestAlertId = id;
  refreshDocumentTitle();
}

export function removeDocumentTitleAlert(id: string): void {
  if (!alerts.delete(id)) return;
  if (latestAlertId === id) latestAlertId = [...alerts.keys()].pop() ?? null;
  refreshDocumentTitle();
}

export function clearDocumentTitleAlerts(): void {
  if (!alerts.size) return;
  alerts.clear();
  latestAlertId = null;
  refreshDocumentTitle();
}

export function hasDocumentTitleAlerts(): boolean {
  return alerts.size > 0;
}

export function composeDocumentTitle(pathname: string, showNotification = false): string {
  const normalizedPath = normalizePathname(pathname);
  const pageTitle =
    routeTitleOverride && routeTitleOverride.pathname === normalizedPath
      ? `${routeTitleOverride.title} | ${SITE_NAME}`
      : getPageTitle(pathname);
  const title = timerPrefix ? `${timerPrefix} ${pageTitle}` : pageTitle;
  if (!showNotification || !alerts.size) return title;
  const notifications = [...alerts.values()];
  const count = notifications.reduce((sum, alert) => sum + alert.count, 0);
  // The newest event replaces older ones, like Facebook's tab title.
  const message = (latestAlertId && alerts.get(latestAlertId)?.message) || notifications[notifications.length - 1].message;
  return `(${count}) ${message} | ${title}`;
}
