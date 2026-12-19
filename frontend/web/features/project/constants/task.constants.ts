import { TaskPriority, TaskStatus } from "../types/project";

export const TASK_MIN_DURATION_MS = 60 * 60 * 1000;

export const TASK_ASSIGNEE_LABELS = {
  field: "Assignee",
  unassigned: "Unassigned",
  assignToMe: "Assign to me",
  select: "Select task assignee",
  search: "Search project members",
  searchPlaceholder: "Search members...",
  loading: "Loading project members...",
  loadError: "Could not load project members.",
  retry: "Try again",
  empty: "No project members found.",
  unavailable: "Selected member is no longer available",
  hint: "Optional. Assign this task to an active project member.",
} as const;

// Header and rows share tracks; the minimum width includes 32px horizontal padding.
export const BACKLOG_LAYOUT = {
  columns:
    "grid-cols-[minmax(240px,1fr)_120px_110px_72px_72px_160px] pointer-coarse:grid-cols-[minmax(240px,1fr)_120px_110px_72px_72px_192px]",
  minWidth: "min-w-[806px] pointer-coarse:min-w-[838px]",
} as const;

export const TASK_STATUS_OPTIONS = [
  { value: TaskStatus.TODO, label: "To Do" },
  { value: TaskStatus.IN_PROGRESS, label: "In Progress" },
  { value: TaskStatus.IN_REVIEW, label: "In Review" },
  { value: TaskStatus.DONE, label: "Done" },
  { value: TaskStatus.CANCELLED, label: "Cancelled" },
] as const;

export const TASK_STATUS_SELECT_OPTIONS = TASK_STATUS_OPTIONS;

export const TASK_STATUS_RESTRICTIONS = {
  current: "This is the current status.",
  backwards: "Task status cannot move backwards",
  readOnly: "Completed or cancelled tasks are read-only",
  openSubtasks: "Complete all subtasks before marking this task as done.",
} as const;

export const ARCHIVED_PROJECT_TASK_FEEDBACK = {
  backendMessage: "Archived projects are read-only",
  createTask: "This project is archived, so new tasks can't be added. Restore the project to keep working on it.",
} as const;

export const INACTIVE_PROJECT_TASK_FEEDBACK = {
  onHoldBackendMessage:
    "On-hold projects cannot accept new tasks. Set the project to Active first.",
  completedBackendMessage: "Completed projects are read-only",
  archivedDisabledReason:
    "This project is archived. Restore it to Active to add tasks.",
  onHoldDisabledReason:
    "This project is on hold. Set it back to Active to add tasks.",
  completedDisabledReason: "This project is completed and read-only.",
} as const;

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  [TaskPriority.URGENT]: "Urgent",
  [TaskPriority.HIGH]: "High",
  [TaskPriority.MEDIUM]: "Medium",
  [TaskPriority.LOW]: "Low",
};

export const TASK_PRIORITY_OPTIONS = [
  { value: TaskPriority.LOW, label: "Low" },
  { value: TaskPriority.MEDIUM, label: "Medium" },
  { value: TaskPriority.HIGH, label: "High" },
  { value: TaskPriority.URGENT, label: "Urgent" },
] as const;

export const TASK_DRAWER_STATUS_OPTIONS = [
  { value: TaskStatus.TODO, label: "To Do", color: "text-muted-foreground bg-muted hover:bg-accent" },
  { value: TaskStatus.IN_PROGRESS, label: "In Progress", color: "text-info-content bg-primary-soft hover:bg-accent" },
  { value: TaskStatus.IN_REVIEW, label: "In Review", color: "text-warning-content bg-warning-soft hover:bg-warning-soft" },
  { value: TaskStatus.DONE, label: "Done", color: "text-success-content bg-success-soft hover:bg-success-soft" },
  { value: TaskStatus.CANCELLED, label: "Cancelled", color: "text-destructive-content bg-destructive-soft hover:bg-destructive-soft border border-border" },
] as const;

export const TASK_PRIORITY_SELECT_OPTIONS = TASK_PRIORITY_OPTIONS;
export const TASK_DRAWER_PRIORITY_OPTIONS = TASK_PRIORITY_OPTIONS;

export const TASK_STATUS_CHART_CONFIG = [
  { status: TaskStatus.TODO, label: "To Do", color: "var(--info-content)" },
  { status: TaskStatus.IN_PROGRESS, label: "In Progress", color: "var(--link)" },
  { status: TaskStatus.IN_REVIEW, label: "In Review", color: "var(--warning-content)" },
  { status: TaskStatus.DONE, label: "Done", color: "var(--success-content)" },
  { status: TaskStatus.CANCELLED, label: "Cancelled", color: "var(--destructive-content)" },
] as const;

export const TASK_PRIORITY_CHART_CONFIG = [
  { priority: TaskPriority.URGENT, label: "Urgent", color: "bg-destructive-content" },
  { priority: TaskPriority.HIGH, label: "High", color: "bg-warning-content" },
  { priority: TaskPriority.MEDIUM, label: "Medium", color: "bg-link" },
  { priority: TaskPriority.LOW, label: "Low", color: "bg-muted-foreground" },
] as const;

export const GANTT_STATUS_LEGEND = [
  { status: TaskStatus.TODO, label: "To Do", color: "bg-muted-foreground" },
  { status: TaskStatus.IN_PROGRESS, label: "In Progress", color: "bg-link" },
  { status: TaskStatus.IN_REVIEW, label: "In Review", color: "bg-warning-content" },
  { status: TaskStatus.DONE, label: "Done", color: "bg-success-content" },
  { status: TaskStatus.CANCELLED, label: "Cancelled", color: "bg-destructive-content" },
] as const;
