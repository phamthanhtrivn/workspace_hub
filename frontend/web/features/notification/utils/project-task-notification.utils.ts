import { NotificationType, type Notification } from "../types/notification.types";
import { getProjectTaskLink, isProjectResourceId } from "../../project/utils/project-task-link";
import {
  taskDetailSectionFromActivityField,
  type TaskDetailFocusTarget,
} from "../../project/constants/task-detail-focus.constants";

export interface ProjectTaskNotificationMetadata {
  projectId: string;
  taskId: string;
  projectName?: string;
  taskTitle?: string;
  taskNumber?: number;
  focus?: TaskDetailFocusTarget;
}

function firstChangedField(notification: Notification): string | undefined {
  const changes = notification.metadata?.changes;
  const field = Array.isArray(changes) ? changes[0]?.field : undefined;
  return typeof field === "string" ? field : undefined;
}

function getNotificationFocus(notification: Notification): TaskDetailFocusTarget | undefined {
  const section = taskDetailSectionFromActivityField(firstChangedField(notification));
  if (!section) return undefined;
  const commentId = notification.metadata?.commentId;
  return typeof commentId === "string" && isProjectResourceId(commentId)
    ? { section, commentId }
    : { section };
}

export function isProjectTaskNotification(notification: Notification): boolean {
  return notification.type === NotificationType.PROJECT_TASK_ASSIGNED ||
    notification.type === NotificationType.PROJECT_TASK_UNASSIGNED ||
    notification.type === NotificationType.PROJECT_TASK_DELETED ||
    notification.type === NotificationType.PROJECT_TASK_UPDATED;
}

export function getProjectTaskNotificationMetadata(
  notification: Notification,
): ProjectTaskNotificationMetadata | undefined {
  if (!isProjectTaskNotification(notification)) return undefined;
  const metadata = notification.metadata;
  if (!metadata || typeof metadata.projectId !== "string" || typeof metadata.taskId !== "string" ||
    !isProjectResourceId(metadata.projectId) || !isProjectResourceId(metadata.taskId)) return undefined;
  return {
    projectId: metadata.projectId,
    taskId: metadata.taskId,
    projectName: typeof metadata.projectName === "string" ? metadata.projectName.trim() || undefined : undefined,
    taskTitle: typeof metadata.taskTitle === "string" ? metadata.taskTitle.trim() || undefined : undefined,
    taskNumber: typeof metadata.taskNumber === "number" && Number.isSafeInteger(metadata.taskNumber) && metadata.taskNumber > 0
      ? metadata.taskNumber : undefined,
    focus: getNotificationFocus(notification),
  };
}

export function getProjectTaskNotificationLink(notification: Notification): string | undefined {
  const metadata = getProjectTaskNotificationMetadata(notification);
  if (metadata && notification.type === NotificationType.PROJECT_TASK_DELETED) return `/projects/${metadata.projectId}`;
  return metadata ? getProjectTaskLink(metadata.projectId, metadata.taskId, metadata.focus) : undefined;
}

export function projectTaskNotificationHeading(notification: Notification, senderName: string): string {
  if (notification.metadata?.activityKind === 'COMMENT') {
    const field = firstChangedField(notification);
    if (field === 'comment_created') return `${senderName} commented in a task`;
    if (field === 'comment_updated') return `${senderName} edited a comment in a task`;
    if (field === 'comment_deleted') return `${senderName} deleted a comment in a task`;
    return `${senderName} updated a comment in a task`;
  }
  if (notification.type === NotificationType.PROJECT_TASK_UNASSIGNED) return `${senderName} removed your task assignment`;
  if (notification.type === NotificationType.PROJECT_TASK_DELETED) return `${senderName} deleted a task`;
  const changes = Array.isArray(notification.metadata?.changes) ? notification.metadata.changes : [];
  if (changes.some((change: { field?: string }) => change.field === 'created') && notification.type !== NotificationType.PROJECT_TASK_ASSIGNED) return `${senderName} created a task`;
  return notification.type === NotificationType.PROJECT_TASK_ASSIGNED
    ? `${senderName} assigned a task to you`
    : `${senderName} updated a task`;
}

export function projectTaskNotificationDescription(
  notification: Notification,
  taskTitle?: string,
  taskNumber?: number,
): string {
  if (!taskTitle) return notification.content;
  return taskNumber ? `TASK-${taskNumber} · ${taskTitle}` : taskTitle;
}
