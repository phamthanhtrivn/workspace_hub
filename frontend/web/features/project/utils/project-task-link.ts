import type { TaskDetailFocusTarget } from "../constants/task-detail-focus.constants";
import { PROJECT_DETAIL_QUERY } from "./project-navigation";

const PROJECT_RESOURCE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isProjectResourceId(value: string): boolean {
  return PROJECT_RESOURCE_ID_PATTERN.test(value);
}

export function getProjectTaskLink(
  projectId: string,
  taskId: string,
  focus?: TaskDetailFocusTarget,
): string | undefined {
  if (!isProjectResourceId(projectId) || !isProjectResourceId(taskId)) return undefined;
  const query = new URLSearchParams({ [PROJECT_DETAIL_QUERY.taskId]: taskId });
  if (focus) {
    query.set(PROJECT_DETAIL_QUERY.focus, focus.section);
    if (focus.commentId && isProjectResourceId(focus.commentId)) {
      query.set(PROJECT_DETAIL_QUERY.commentId, focus.commentId);
    }
  }
  return `/projects/${projectId}?${query.toString()}`;
}
