"use client";

import { useEffect } from "react";
import ChatMessageAlertManager from "./chat-message-alert-manager";
import PushSubscriptionManager from "./push-subscription-manager";
import ServiceWorkerNavigationListener from "./service-worker-navigation-listener";
import SpaceNotificationAlertManager from "./space-notification-alert-manager";
import CalendarReminderAlertManager from "./calendar-reminder-alert-manager";
import { installNotificationAudioUnlock } from "../utils/notification-alert.utils";

export default function NotificationManagers() {
  useEffect(() => installNotificationAudioUnlock(), []);

  return (
    <>
      <PushSubscriptionManager />
      <ServiceWorkerNavigationListener />
      <SpaceNotificationAlertManager />
      <CalendarReminderAlertManager />
      <ChatMessageAlertManager />
    </>
  );
}
