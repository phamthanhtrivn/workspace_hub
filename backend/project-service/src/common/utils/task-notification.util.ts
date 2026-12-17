import { KAFKA_EVENTS } from "../constants/kafka.constants";
import type { ProjectNotification } from "../adapters/project-communication.port";
import { projectNotificationIdentity } from "./project-notification.util";
import {
  TASK_NOTIFICATION_QUERY,
  type TaskNotificationFocus,
} from "../constants/task-notification-focus.constants";

export type TaskNotificationFocusTarget = {
  section?: TaskNotificationFocus;
  commentId?: string;
};

export function taskNotificationLink(
  projectId: string,
  taskId: string,
  focus?: TaskNotificationFocusTarget,
): string {
  const query = new URLSearchParams({ [TASK_NOTIFICATION_QUERY.TASK_ID]: taskId });
  if (focus?.section) {
    query.set(TASK_NOTIFICATION_QUERY.FOCUS, focus.section);
    if (focus.commentId) query.set(TASK_NOTIFICATION_QUERY.COMMENT_ID, focus.commentId);
  }
  return `/projects/${projectId}?${query.toString()}`;
}

type TaskNotificationType =
  | typeof KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_ASSIGNED
  | typeof KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_UNASSIGNED
  | typeof KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_DELETED
  | typeof KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_UPDATED;

export function isTaskNotification(type: string): type is TaskNotificationType {
  return (
    type === KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_ASSIGNED ||
    type === KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_UNASSIGNED ||
    type === KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_DELETED ||
    type === KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_UPDATED
  );
}

export function taskNotificationContent(
  type: TaskNotificationType,
  metadata: Record<string, unknown>,
  senderName = "A project member",
): string | undefined {
  const { taskTitle, taskNumber, projectName } = metadata;
  if (
    typeof taskTitle !== "string" ||
    typeof projectName !== "string" ||
    !Number.isSafeInteger(taskNumber) ||
    Number(taskNumber) < 1
  )
    return undefined;
  const task = `TASK-${taskNumber} "${taskTitle}"`;
  if (metadata.activityKind === 'COMMENT') {
    const changes = Array.isArray(metadata.changes) ? metadata.changes : [];
    const field = (changes[0] as { field?: string } | undefined)?.field;
    return `${senderName} ${field === 'comment_created' ? 'added' : field === 'comment_updated' ? 'edited' : 'deleted'} a comment in ${task} in project "${projectName}".`;
  }
  if (type === KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_UNASSIGNED)
    return `${senderName} removed you from ${task} in project "${projectName}".`;
  if (type === KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_DELETED)
    return `${senderName} deleted ${task} in project "${projectName}".`;
  const changes = Array.isArray(metadata.changes) ? metadata.changes as Array<{ field?: string; after?: unknown }> : [];
  if (changes.some((change) => change.field === 'created') && type !== KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_ASSIGNED)
    return `${senderName} created ${task} in project "${projectName}".`;
  return type === KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_ASSIGNED
    ? `${senderName} assigned ${task} to you in project "${projectName}".`
    : `${senderName} updated ${task} in project "${projectName}".`;
}

export function buildTaskNotification(input: {
  type: TaskNotificationType;
  recipientId: string;
  senderId: string;
  project: { id: string; name: string; icon?: string | null; color?: string | null };
  task: { id: string; title: string; taskNumber: number };
  focus?: TaskNotificationFocusTarget;
}): ProjectNotification {
  const { type, recipientId, senderId, project, task, focus } = input;
  const metadata: Record<string, unknown> = {
    taskId: task.id,
    ...projectNotificationIdentity(project),
    taskTitle: task.title,
    taskNumber: task.taskNumber,
  };
  if (focus?.commentId) metadata.commentId = focus.commentId;
  return {
    recipientId,
    senderId,
    type,
    title:
      type === KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_ASSIGNED
        ? "You were assigned a task"
        : type === KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_UNASSIGNED ? 'Task assignment removed'
        : type === KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_DELETED ? 'Task deleted' : "Task updated",
    content: taskNotificationContent(type, metadata)!,
    link: type === KAFKA_EVENTS.NOTIFICATION.PROJECT_TASK_DELETED ? `/projects/${project.id}` : taskNotificationLink(project.id, task.id, focus),
    metadata,
  };
}
