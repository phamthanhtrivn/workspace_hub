import { getActionErrorMessage } from "@/lib/permission-feedback";
import type { Dispatch, SetStateAction } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { UpdateTaskPayload } from "../api/task.api";
import { isArchivedProjectTaskError } from "../api/task-error-policy";
import { ARCHIVED_PROJECT_TASK_FEEDBACK } from "../constants/task.constants";
import type { TaskFormValues } from "../components/dialogs/task-form-dialog";
import type { ProjectPermissions } from "../project-permissions";
import { getTaskStatusTransitionReason } from "../task-status-transition";
import type { TaskDrawerUpdatePayload } from "../types/task-detail-drawer.types";
import {
  isTerminalTaskStatus,
  TaskStatus,
  type ProjectMember,
  type Task,
  type TaskAssignee,
} from "../types/project";

const BACKEND_TASK_FIELDS = new Set([
  "title",
  "description",
  "status",
  "priority",
  "startDate",
  "dueDate",
  "allDay",
  "assigneeUserId",
  "parentTaskId",
  "clearParent",
]);

interface ProjectTaskActionOptions {
  projectId: string;
  tasks: Task[];
  members: ProjectMember[];
  permissions: ProjectPermissions;
  setSelectedTask: Dispatch<SetStateAction<Task | null>>;
  setStatusOverrides: Dispatch<SetStateAction<Record<string, TaskStatus>>>;
  rejectChange: (taskId: string) => boolean;
  closeTaskForm: () => void;
  createTask: (payload: TaskFormValues) => Promise<Task>;
  updateTask: (input: { taskId: string; payload: UpdateTaskPayload }) => Promise<unknown>;
}

function resolveAssignees(
  current: TaskAssignee[],
  payload: TaskDrawerUpdatePayload,
  members: ProjectMember[],
  taskId: string,
): TaskAssignee[] {
  if (payload.assignees) return payload.assignees;
  if (!("assigneeUserId" in payload)) return current;
  const userId = payload.assigneeUserId;
  if (!userId) return [];
  const member = members.find((item) => item.userId === userId);
  if (!member) return [];
  return [{
    id: `ta-${Date.now()}`,
    taskId,
    userId: member.userId,
    displayName: member.displayName,
    avatarUrl: member.avatarUrl,
    assignedAt: new Date().toISOString(),
  }];
}

export function useProjectTaskActions(options: ProjectTaskActionOptions) {
  const queryClient = useQueryClient();

  const applyTaskUpdate = (
    task: Task,
    taskId: string,
    payload: TaskDrawerUpdatePayload,
  ): Task => {
    if (task.id !== taskId) return task;
    const taskPatch = { ...payload };
    delete taskPatch.clearParent;
    delete taskPatch.assignees;
    const parentTaskId = payload.clearParent
      ? undefined
      : "parentTaskId" in taskPatch
        ? taskPatch.parentTaskId
        : task.parentTaskId;
    return {
      ...task,
      ...taskPatch,
      parentTaskId,
      assignees: resolveAssignees(task.assignees, payload, options.members, taskId),
    } as Task;
  };

  const moveTask = async (taskId: string, newStatus: TaskStatus) => {
    const task = options.tasks.find((item) => item.id === taskId);
    if (!task || task.status === newStatus) return;
    if (isTerminalTaskStatus(task.status) || !options.permissions.canContributeTask(task)) return;
    const restriction = getTaskStatusTransitionReason(task, newStatus, options.tasks);
    if (restriction) {
      toast.error(restriction);
      return;
    }

    options.setStatusOverrides((current) => ({ ...current, [taskId]: newStatus }));
    try {
      await options.updateTask({ taskId, payload: { status: newStatus } });
      options.setStatusOverrides((current) => {
        const next = { ...current };
        delete next[taskId];
        return next;
      });
      toast.success("Task status updated");
    } catch (permissionError) {
      options.setStatusOverrides((current) => {
        const next = { ...current };
        delete next[taskId];
        return next;
      });
      toast.error(getActionErrorMessage(permissionError, "Failed to update task status"));
    }
  };

  const submitTask = async (values: TaskFormValues) => {
    try {
      await options.createTask(values);
      toast.success("Task created");
      options.closeTaskForm();
    } catch (error) {
      if (isArchivedProjectTaskError(error)) {
        toast.warning(ARCHIVED_PROJECT_TASK_FEEDBACK.createTask);
        return;
      }
      toast.error(getActionErrorMessage(error, error instanceof Error ? error.message : "Failed to save task"));
    }
  };

  const updateTaskDirect = async (taskId: string, payload: TaskDrawerUpdatePayload) => {
    if (options.rejectChange(taskId)) throw new Error("You do not have permission to edit this task");
    const task = options.tasks.find((candidate) => candidate.id === taskId);
    if (task && payload.status && payload.status !== task.status) {
      const restriction = getTaskStatusTransitionReason(task, payload.status, options.tasks);
      if (restriction) {
        toast.error(restriction);
        throw new Error(restriction);
      }
    }
    try {
      const backendPayload = Object.fromEntries(
        Object.entries(payload).filter(([key]) => BACKEND_TASK_FIELDS.has(key)),
      ) as UpdateTaskPayload;
      if (Object.keys(backendPayload).length) {
        await options.updateTask({ taskId, payload: backendPayload });
      }

      queryClient.setQueriesData<Task[]>(
        { queryKey: ["projects", options.projectId, "tasks"] },
        (current) => current?.map((task) => applyTaskUpdate(task, taskId, payload)),
      );
      options.setSelectedTask((current) =>
        current?.id === taskId
          ? applyTaskUpdate(current, taskId, payload)
          : current,
      );
    } catch (error: unknown) {
      const apiError = error as { response?: { data?: { message?: string } } };
      toast.error(getActionErrorMessage(error, apiError.response?.data?.message || "Failed to update task"));
      throw error;
    }
  };

  return { moveTask, submitTask, updateTaskDirect };
}
