import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { buildProjectTaskWhere } from "./task-query";
import { GetProjectTasksQueryDto } from "./dto/get-project-tasks-query.dto";

test("buildProjectTaskWhere handles dateFrom only (overlap with open-ended or due >= from)", () => {
  const query = Object.assign(new GetProjectTasksQueryDto(), {
    dateFrom: "2026-12-10",
  });
  const where = buildProjectTaskWhere("proj-1", "user-1", query);
  const from = new Date("2026-12-10T00:00:00.000+07:00");

  assert.deepEqual(where.AND, [
    {
      OR: [
        { dueDate: { gte: from } },
        { AND: [{ dueDate: null }, { startDate: { gte: from } }] },
      ],
    },
  ]);
});

test("buildProjectTaskWhere handles dateTo only (overlap with open-start or start <= to)", () => {
  const query = Object.assign(new GetProjectTasksQueryDto(), {
    dateTo: "2026-12-20",
  });
  const where = buildProjectTaskWhere("proj-1", "user-1", query);
  const to = new Date("2026-12-20T23:59:59.999+07:00");

  assert.deepEqual(where.AND, [
    {
      OR: [
        { startDate: { lte: to } },
        { AND: [{ startDate: null }, { dueDate: { lte: to } }] },
      ],
    },
  ]);
});

test("buildProjectTaskWhere handles both dateFrom and dateTo and rejects inverted range", () => {
  const query = Object.assign(new GetProjectTasksQueryDto(), {
    dateFrom: "2026-12-10",
    dateTo: "2026-12-20",
  });
  const where = buildProjectTaskWhere("proj-1", "user-1", query);
  const from = new Date("2026-12-10T00:00:00.000+07:00");
  const to = new Date("2026-12-20T23:59:59.999+07:00");

  assert.deepEqual(where.AND, [
    {
      OR: [
        { dueDate: { gte: from } },
        { AND: [{ dueDate: null }, { startDate: { gte: from } }] },
      ],
    },
    {
      OR: [
        { startDate: { lte: to } },
        { AND: [{ startDate: null }, { dueDate: { lte: to } }] },
      ],
    },
  ]);

  assert.throws(
    () =>
      buildProjectTaskWhere(
        "proj-1",
        "user-1",
        Object.assign(new GetProjectTasksQueryDto(), {
          dateFrom: "2026-12-25",
          dateTo: "2026-12-10",
        }),
      ),
    BadRequestException,
  );
});
