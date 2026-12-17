/**
 * Drawer section a task notification scrolls to. The values are part of the
 * notification link contract and mirror project-service's TASK_NOTIFICATION_FOCUS.
 */
export enum TaskDetailSection {
  COMMENTS = "comments",
  CHECKLIST = "checklist",
  DOCUMENTS = "documents",
  SUBTASKS = "subtasks",
  DESCRIPTION = "description",
  PROPERTIES = "properties",
}

export type TaskDetailFocusTarget = {
  section: TaskDetailSection;
  commentId?: string;
};

export const TASK_FOCUS_HIGHLIGHT_DURATION_MS = 1_800;
/** How long to wait for a target to render before settling for its section. */
export const TASK_FOCUS_WAIT_MS = 6_000;
export const TASK_DETAIL_SECTION_ATTRIBUTE = "data-task-section";
/** Set to "true" on a section once its own data has loaded. */
export const TASK_DETAIL_SECTION_READY_ATTRIBUTE = "data-task-section-ready";

const PROPERTY_FIELDS = new Set([
  "status",
  "priority",
  "startDate",
  "dueDate",
  "allDay",
  "assigneeUserId",
]);

const SECTION_BY_PREFIX: Array<[prefix: string, section: TaskDetailSection]> = [
  ["comment_", TaskDetailSection.COMMENTS],
  ["checklist_", TaskDetailSection.CHECKLIST],
  ["documents.", TaskDetailSection.DOCUMENTS],
  ["subtask_", TaskDetailSection.SUBTASKS],
];

const SECTIONS = new Set<string>(Object.values(TaskDetailSection));

export function isTaskDetailSection(value: unknown): value is TaskDetailSection {
  return typeof value === "string" && SECTIONS.has(value);
}

export function taskDetailSectionFromActivityField(
  field: string | undefined,
): TaskDetailSection | undefined {
  if (!field) return undefined;
  if (field === "description") return TaskDetailSection.DESCRIPTION;
  if (PROPERTY_FIELDS.has(field)) return TaskDetailSection.PROPERTIES;
  return SECTION_BY_PREFIX.find(([prefix]) => field.startsWith(prefix))?.[1];
}

export function taskCommentElementId(commentId: string): string {
  return `task-comment-${commentId}`;
}

export function taskDetailSectionSelector(section: TaskDetailSection): string {
  return `[${TASK_DETAIL_SECTION_ATTRIBUTE}="${section}"]`;
}
