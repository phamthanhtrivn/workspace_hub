import {
  NotificationType,
  type Notification,
} from "../types/notification.types";
import { NOTIFICATION_RECEIVED_EVENT } from "./notification-category.utils";

const MAX_REMEMBERED_NOTIFICATIONS = 1000;

export interface NotificationAlertContext {
  isVisible?: () => boolean;
  isFocused?: () => boolean;
}

function isCalendarPushHandledInForeground(
  notification: Notification,
  context?: NotificationAlertContext,
): boolean {
  if (notification.type !== NotificationType.CALENDAR_REMINDER) return false;
  const isPushSignal =
    notification.metadata?.method === "PUSH" ||
    (Array.isArray(notification.metadata?.channels) &&
      notification.metadata.channels.includes("PUSH"));
  if (!isPushSignal) return false;

  const visible =
    context?.isVisible?.() ??
    (typeof document !== "undefined" && document.visibilityState === "visible");
  const focused =
    context?.isFocused?.() ??
    (typeof document !== "undefined" && document.hasFocus());

  return visible && focused;
}

export function listenForNotificationAlerts(
  target: EventTarget,
  seen: Set<string>,
  enabled: boolean,
  alert: (notification: Notification) => void,
  context?: NotificationAlertContext,
) {
  const onReceived = (event: Event) => {
    const notification = (event as CustomEvent<Notification>).detail;
    if (
      !notification ||
      typeof notification.id !== "string" ||
      seen.has(notification.id)
    )
      return;
    seen.add(notification.id);
    if (seen.size > MAX_REMEMBERED_NOTIFICATIONS)
      seen.delete(seen.values().next().value!);
    if (
      enabled &&
      !notification.isRead &&
      !isCalendarPushHandledInForeground(notification, context)
    )
      alert(notification);
  };
  target.addEventListener(NOTIFICATION_RECEIVED_EVENT, onReceived);

  return () =>
    target.removeEventListener(NOTIFICATION_RECEIVED_EVENT, onReceived);
}
