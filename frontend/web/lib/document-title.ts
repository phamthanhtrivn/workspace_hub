import { getPageTitle } from "./page-metadata";

export const DOCUMENT_TITLE_FLASH_INTERVAL_MS = 1_500;
const alerts = new Map<string, { count: number; message: string }>();
const listeners = new Set<() => void>();
let timerPrefix: string | null = null;
let latestAlertId: string | null = null;

export function refreshDocumentTitle(): void {
  listeners.forEach((listener) => listener());
}

export function subscribeDocumentTitle(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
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
  const pageTitle = getPageTitle(pathname);
  const title = timerPrefix ? `${timerPrefix} ${pageTitle}` : pageTitle;
  if (!showNotification || !alerts.size) return title;
  const notifications = [...alerts.values()];
  const count = notifications.reduce((sum, alert) => sum + alert.count, 0);
  // The newest event replaces older ones, like Facebook's tab title.
  const message = (latestAlertId && alerts.get(latestAlertId)?.message) || notifications[notifications.length - 1].message;
  return `(${count}) ${message} | ${title}`;
}
