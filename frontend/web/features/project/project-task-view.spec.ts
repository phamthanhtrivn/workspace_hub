import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildProjectTaskQuery,
  filterProjectTasks,
  type ProjectTaskFilters,
} from "./project-task-view";
import {
  parseProjectTaskFilters,
  projectTaskFilterQuery,
} from "./utils/project-navigation";
import {
  getTaskProjectDateBounds,
  getTaskProjectDateErrors,
} from "./utils/project-date.utils";
import { TaskPriority, TaskStatus, type Task } from "./types/project";

const baseFilters: ProjectTaskFilters = {
  searchQuery: "",
  assigneeIds: [],
  onlyMyIssues: false,
  status: "",
  priority: "",
  quickAssignee: "",
  dateFrom: "",
  dateTo: "",
};

function makeTask(
  id: string,
  startDate?: string,
  dueDate?: string,
): Task {
  return {
    id,
    projectId: "proj-1",
    taskNumber: 1,
    title: `Task ${id}`,
    status: TaskStatus.TODO,
    priority: TaskPriority.MEDIUM,
    allDay: true,
    createdBy: "user-1",
    startDate,
    dueDate,
    assignees: [],
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  } as unknown as Task;
}

test("buildProjectTaskQuery includes dateFrom and dateTo when set and omits when empty", () => {
  assert.deepEqual(buildProjectTaskQuery(baseFilters), {});

  assert.deepEqual(
    buildProjectTaskQuery({
      ...baseFilters,
      dateFrom: "2026-12-10",
      dateTo: "2026-12-20",
    }),
    {
      dateFrom: "2026-12-10",
      dateTo: "2026-12-20",
    },
  );
});

test("filterProjectTasks matches overlapping tasks and excludes unscheduled tasks", () => {
  const tasks = [
    makeTask("both-overlap", "2026-12-05T00:00:00.000Z", "2026-12-12T00:00:00.000Z"),
    makeTask("both-outside", "2026-12-01T00:00:00.000Z", "2026-12-09T00:00:00.000Z"),
    makeTask("start-only-in", "2026-12-15T00:00:00.000Z", undefined),
    makeTask("start-only-out", "2026-12-25T00:00:00.000Z", undefined),
    makeTask("due-only-in", undefined, "2026-12-18T00:00:00.000Z"),
    makeTask("due-only-out", undefined, "2026-12-08T00:00:00.000Z"),
    makeTask("unscheduled", undefined, undefined),
  ];

  const filtered = filterProjectTasks(tasks, {
    ...baseFilters,
    dateFrom: "2026-12-10",
    dateTo: "2026-12-20",
  });

  assert.deepEqual(
    filtered.map((t) => t.id),
    ["both-overlap", "start-only-in", "due-only-in"],
  );
});

test("parseProjectTaskFilters and projectTaskFilterQuery round-trip dateFrom and dateTo", () => {
  const params = projectTaskFilterQuery(new URLSearchParams(), {
    ...baseFilters,
    dateFrom: "2026-12-10",
    dateTo: "2026-12-20",
  });
  assert.equal(params.get("dateFrom"), "2026-12-10");
  assert.equal(params.get("dateTo"), "2026-12-20");

  const parsed = parseProjectTaskFilters(params);
  assert.equal(parsed.dateFrom, "2026-12-10");
  assert.equal(parsed.dateTo, "2026-12-20");
});

test("getTaskProjectDateBounds and getTaskProjectDateErrors enforce project start/end bounds and skip end when absent", () => {
  assert.deepEqual(
    getTaskProjectDateBounds("2026-12-10T00:00:00.000Z", "2026-12-20T00:00:00.000Z", true),
    { min: "2026-12-10", max: "2026-12-20" },
  );
  assert.deepEqual(
    getTaskProjectDateBounds("2026-12-10T00:00:00.000Z", null, false),
    { min: "2026-12-10T00:00", max: undefined },
  );

  assert.deepEqual(
    getTaskProjectDateErrors({
      start: "2026-12-10",
      end: "2026-12-20",
      projectStartDate: "2026-12-10",
      projectDueDate: "2026-12-20",
    }),
    {},
  );

  const beforeStart = getTaskProjectDateErrors({
    start: "2026-12-09",
    end: "2026-12-15",
    projectStartDate: "2026-12-10",
    projectDueDate: "2026-12-20",
  });
  assert.ok(beforeStart.start);
  assert.equal(beforeStart.end, undefined);

  const afterEnd = getTaskProjectDateErrors({
    start: "2026-12-15",
    end: "2026-12-21",
    projectStartDate: "2026-12-10",
    projectDueDate: "2026-12-20",
  });
  assert.equal(afterEnd.start, undefined);
  assert.ok(afterEnd.end);

  assert.deepEqual(
    getTaskProjectDateErrors({
      start: "2026-12-15",
      end: "2028-05-01",
      projectStartDate: "2026-12-10",
      projectDueDate: null,
    }),
    {},
  );
});
