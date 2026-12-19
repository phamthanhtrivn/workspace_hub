import { Prisma, NotificationType } from "@prisma/client";

export type NotificationMetadata = Record<string, unknown>;
export type NotificationCategory =
  | "ALL"
  | "PROJECT"
  | "CHAT"
  | "CALENDAR"
  | "MEETING"
  | "DOCUMENT";

const CATEGORY_TYPES: Record<
  Exclude<NotificationCategory, "ALL" | "DOCUMENT">,
  NotificationType[]
> = {
  PROJECT: [
    NotificationType.PROJECT_INVITATION,
    NotificationType.PROJECT_INVITATION_ACCEPTED,
    NotificationType.PROJECT_INVITATION_DECLINED,
    NotificationType.PROJECT_PERMISSIONS_UPDATED,
    NotificationType.PROJECT_MEMBER_REMOVED,
    NotificationType.PROJECT_TASK_UNASSIGNED,
    NotificationType.PROJECT_TASK_DELETED,
    NotificationType.PROJECT_TASK_ASSIGNED,
    NotificationType.PROJECT_TASK_UPDATED,
    NotificationType.PROJECT_SPRINT_STARTED,
    NotificationType.PROJECT_DUE_SOON,
  ],
  CHAT: [
    NotificationType.CHANNEL_MEMBER_ADDED,
    NotificationType.CHANNEL_MEMBER_REMOVED,
    NotificationType.CHANNEL_OWNERSHIP_TRANSFERRED,
    NotificationType.SPACE_INVITATION,
    NotificationType.SPACE_INVITATION_ACCEPTED,
    NotificationType.SPACE_INVITATION_DECLINED,
    NotificationType.SPACE_DISBANDED,
    NotificationType.SPACE_MEMBER_REMOVED,
    NotificationType.SPACE_OWNERSHIP_TRANSFERRED,
    NotificationType.CHANNEL_DISBANDED,
    NotificationType.CHAT_GROUP_INVITATION,
    NotificationType.CHAT_INVITATION_ACCEPTED,
    NotificationType.CHAT_INVITATION_DECLINED,
  ],
  CALENDAR: [NotificationType.CALENDAR_REMINDER],
  MEETING: [
    NotificationType.MEETING_INVITATION,
    NotificationType.MEETING_INVITATION_STATUS,
    NotificationType.MEETING_INVITATION_DECLINED,
    NotificationType.MEETING_UPDATED,
    NotificationType.MEETING_CANCELLED,
  ],
};

export const NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  "ALL",
  "PROJECT",
  "CHAT",
  "CALENDAR",
  "MEETING",
  "DOCUMENT",
];

export type NotificationUnreadCountsByCategory = Record<
  NotificationCategory,
  number
>;

export interface NotificationDateRange {
  fromDate?: Date;
  toDate?: Date;
}

export function isNotificationCategory(
  value: string | undefined,
): value is NotificationCategory {
  return Boolean(
    value && NOTIFICATION_CATEGORIES.includes(value as NotificationCategory),
  );
}

export function getNotificationCategoryWhere(
  category: NotificationCategory,
): NotificationWhereInput {
  if (category === "ALL") return {};
  if (category === "DOCUMENT") {
    return {
      OR: [
        { type: { in: [NotificationType.DOCUMENT_SHARED, NotificationType.DOCUMENT_PERMISSION_UPDATED, NotificationType.DOCUMENT_SHARE_REMOVED] } },
        { link: { startsWith: "/documents" } },
      ],
    };
  }
  return {
    type: {
      in: CATEGORY_TYPES[category],
    },
  };
}

export interface PushNotificationPayload {
  tag?: string;
  title: string;
  content: string;
  link?: string;
  senderName?: string;
  senderAvatar?: string;
}

export interface WebPushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface KafkaNotificationPayload {
  recipientId?: string;
  senderId?: string;
  senderName?: string;
  senderAvatar?: string;
  type: NotificationType;
  title: string;
  content: string;
  link?: string;
  metadata?: NotificationMetadata;
}

export interface KafkaNotificationMessage {
  value?: KafkaNotificationPayload;
  [key: string]: unknown;
}

export type NotificationWhereInput = Prisma.NotificationWhereInput;
