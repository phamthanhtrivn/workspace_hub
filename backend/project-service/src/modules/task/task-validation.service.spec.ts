import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { TaskValidationService } from "./task-validation.service";

const service = new TaskValidationService({} as never);

test("validateWithinProjectDates allows task dates inside [project.startDate, project.dueDate]", () => {
  const project = {
    startDate: new Date("2026-12-10T00:00:00.000Z"),
    dueDate: new Date("2026-12-20T00:00:00.000Z"),
  };

  assert.doesNotThrow(() =>
    service.validateWithinProjectDates(
      project,
      new Date("2026-12-10T00:00:00.000Z"),
      new Date("2026-12-20T16:30:00.000Z"),
    ),
  );
  assert.doesNotThrow(() =>
    service.validateWithinProjectDates(project, null, null),
  );
});

test("validateWithinProjectDates rejects task dates before project.startDate or after project.dueDate", () => {
  const project = {
    startDate: new Date("2026-12-10T00:00:00.000Z"),
    dueDate: new Date("2026-12-20T00:00:00.000Z"),
  };

  assert.throws(
    () =>
      service.validateWithinProjectDates(
        project,
        new Date("2026-12-09T00:00:00.000Z"),
        new Date("2026-12-15T00:00:00.000Z"),
      ),
    BadRequestException,
  );

  assert.throws(
    () =>
      service.validateWithinProjectDates(
        project,
        new Date("2026-12-12T00:00:00.000Z"),
        new Date("2026-12-21T00:00:00.000Z"),
      ),
    BadRequestException,
  );
});

test("validateWithinProjectDates skips upper bound check when project.dueDate is null", () => {
  const project = {
    startDate: new Date("2026-12-10T00:00:00.000Z"),
    dueDate: null,
  };

  assert.doesNotThrow(() =>
    service.validateWithinProjectDates(
      project,
      new Date("2026-12-10T00:00:00.000Z"),
      new Date("2028-06-01T00:00:00.000Z"),
    ),
  );

  assert.throws(
    () =>
      service.validateWithinProjectDates(
        project,
        new Date("2026-12-09T00:00:00.000Z"),
        new Date("2026-12-15T00:00:00.000Z"),
      ),
    BadRequestException,
  );
});
