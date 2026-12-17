import type { UpdateTaskPayload } from "../api/task.api";
import type {
  ProjectMember,
  Project,
  Task,
  TaskChecklist,
  TaskDependency,
  TaskLabel,
} from "./project";
import type { TaskDetailFocusTarget } from "../constants/task-detail-focus.constants";

export type TaskDrawerUpdatePayload = UpdateTaskPayload & {
  assignees?: Task["assignees"];
  assigneeUserId?: string | null;
};

export interface TaskDetailDrawerProps {
  task: Task | null;
  tasks?: Task[];
  members?: ProjectMember[];
  project?: Project;
  onClose: () => void;
  onOpenChat?: (task: Task) => void;
  onTaskClick?: (task: Task) => void;
  onUpdateTask?: (taskId: string, payload: TaskDrawerUpdatePayload) => Promise<void>;
  onCreateSubtask?: (task: Task) => void;
  onCreateChecklist?: (taskId: string, title: string) => Promise<TaskChecklist>;
  onUpdateChecklist?: (checklistId: string, completed: boolean) => Promise<TaskChecklist>;
  onDeleteChecklist?: (checklistId: string) => Promise<void>;
  labels?: TaskLabel[];
  onToggleLabel?: (taskId: string, labelId: string, attached: boolean) => Promise<void>;
  dependencies?: TaskDependency[];
  onCreateDependency?: (successorTaskId: string, predecessorTaskId: string) => Promise<void>;
  onDeleteDependency?: (successorTaskId: string, predecessorTaskId: string) => Promise<void>;
  canEditTask?: boolean;
  canContributeTask?: boolean;
  canComment?: boolean;
  canEditDocuments?: boolean;
  /** What a notification link asked the drawer to scroll to. */
  focusTarget?: TaskDetailFocusTarget;
  /** Called once the drawer has scrolled to `focusTarget`. */
  onFocusTargetConsumed?: () => void;
}
