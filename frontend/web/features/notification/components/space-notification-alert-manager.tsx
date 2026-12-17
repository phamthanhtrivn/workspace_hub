"use client";

import { useEffect, useRef } from "react";
import { listenForNotificationAlerts } from '../utils/notification-alert-events';
import { useFlashingDocumentTitle } from "../hooks/useFlashingDocumentTitle";
import { playNotificationSound } from "../utils/notification-alert.utils";
import { ALERT_TITLE } from "../constants/notification-alert.constants";
import { useNotificationAlertPreference } from "@/features/user-setting/hooks/useNotificationAlertPreference";

export default function SpaceNotificationAlertManager() {
  const knownIdsRef = useRef<Set<string>>(new Set());
  const titleAlert = useFlashingDocumentTitle(ALERT_TITLE.newNotification);
  const shouldRunNotificationAlert = useNotificationAlertPreference();

  useEffect(() => {
    return listenForNotificationAlerts(window, knownIdsRef.current, shouldRunNotificationAlert, (notification) => {
      playNotificationSound();
      titleAlert.increment(
        notification.senderName
          ? ALERT_TITLE.notification(notification.senderName)
          : ALERT_TITLE.newNotification,
      );
    });
  }, [shouldRunNotificationAlert, titleAlert]);

  return null;
}
