/** Drawer section a task notification should scroll to. Mirrored by the web app. */
export const TASK_NOTIFICATION_FOCUS = {
  COMMENTS: 'comments',
  CHECKLIST: 'checklist',
  DOCUMENTS: 'documents',
  SUBTASKS: 'subtasks',
  DESCRIPTION: 'description',
  PROPERTIES: 'properties',
} as const;

export type TaskNotificationFocus =
  (typeof TASK_NOTIFICATION_FOCUS)[keyof typeof TASK_NOTIFICATION_FOCUS];

export const TASK_NOTIFICATION_QUERY = {
  TASK_ID: 'taskId',
  FOCUS: 'focus',
  COMMENT_ID: 'commentId',
} as const;

const PROPERTY_FIELDS = new Set([
  'status',
  'priority',
  'startDate',
  'dueDate',
  'allDay',
  'assigneeUserId',
]);

const FOCUS_BY_PREFIX: Array<[prefix: string, focus: TaskNotificationFocus]> = [
  ['comment_', TASK_NOTIFICATION_FOCUS.COMMENTS],
  ['checklist_', TASK_NOTIFICATION_FOCUS.CHECKLIST],
  ['documents.', TASK_NOTIFICATION_FOCUS.DOCUMENTS],
  ['subtask_', TASK_NOTIFICATION_FOCUS.SUBTASKS],
];

export function taskNotificationFocusFromField(
  field: string | undefined,
): TaskNotificationFocus | undefined {
  if (!field) return undefined;
  if (field === 'description') return TASK_NOTIFICATION_FOCUS.DESCRIPTION;
  if (PROPERTY_FIELDS.has(field)) return TASK_NOTIFICATION_FOCUS.PROPERTIES;
  return FOCUS_BY_PREFIX.find(([prefix]) => field.startsWith(prefix))?.[1];
}
