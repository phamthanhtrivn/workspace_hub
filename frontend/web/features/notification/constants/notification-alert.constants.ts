/** Sounds are separate so users can tell a chat message from a workspace bell notification. */
export const ALERT_SOUND = {
  MESSAGE: "/assets/sounds/message_notification.mp3",
  WORKSPACE_NOTIFICATION: "/assets/sounds/workspace_notification.mp3",
} as const;

export type AlertSoundSrc = (typeof ALERT_SOUND)[keyof typeof ALERT_SOUND];

/** Browser-tab titles show who/what only, never the message content. */
export const ALERT_TITLE = {
  fallbackSender: "Someone",
  newMessage: "New message",
  newNotification: "New notification",
  directMessage: (sender: string) => `${sender} sent you a message`,
  channelMessage: (sender: string, channelName: string) =>
    `${sender} in #${channelName}`,
  mention: (sender: string) => `${sender} mentioned you`,
  notification: (sender: string) => `${sender} sent you a notification`,
} as const;
