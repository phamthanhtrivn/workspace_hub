import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TaskDetailSection,
  isTaskDetailSection,
  taskDetailSectionFromActivityField,
} from "./task-detail-focus.constants";

test("activity fields map to the drawer section they change", () => {
  const cases: Array<[string, TaskDetailSection | undefined]> = [
    ["comment_created", TaskDetailSection.COMMENTS],
    ["comment_updated", TaskDetailSection.COMMENTS],
    ["checklist_completed", TaskDetailSection.CHECKLIST],
    ["documents.detached", TaskDetailSection.DOCUMENTS],
    ["subtask_removed", TaskDetailSection.SUBTASKS],
    ["description", TaskDetailSection.DESCRIPTION],
    ["status", TaskDetailSection.PROPERTIES],
    ["assigneeUserId", TaskDetailSection.PROPERTIES],
    ["title", undefined],
    ["label_attached", undefined],
    ["created", undefined],
  ];
  for (const [field, section] of cases) {
    assert.equal(taskDetailSectionFromActivityField(field), section, field);
  }
});

test("only known sections are accepted from the URL", () => {
  assert.equal(isTaskDetailSection("comments"), true);
  assert.equal(isTaskDetailSection("activity"), false);
  assert.equal(isTaskDetailSection(null), false);
});
