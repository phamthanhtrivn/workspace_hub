import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException, ConflictException } from "@nestjs/common";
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

test("validateDateRange requires at least 1 hour between startDate and dueDate for timed tasks", () => {
  const start = new Date("2026-12-19T09:00:00.000Z");
  const sameTime = new Date("2026-12-19T09:00:00.000Z");
  const fiftyNineMin = new Date("2026-12-19T09:59:00.000Z");
  const oneHour = new Date("2026-12-19T10:00:00.000Z");
  const beforeStart = new Date("2026-12-19T08:00:00.000Z");

  assert.throws(
    () => service.validateDateRange(start, beforeStart, false),
    ConflictException,
  );
  assert.throws(
    () => service.validateDateRange(start, sameTime, false),
    BadRequestException,
  );
  assert.throws(
    () => service.validateDateRange(start, fiftyNineMin, false),
    BadRequestException,
  );
  assert.doesNotThrow(() => service.validateDateRange(start, oneHour, false));
  // All-day tasks allow same day
  assert.doesNotThrow(() => service.validateDateRange(start, sameTime, true));
  // Legacy tasks keep working when schedule fields are untouched
  assert.doesNotThrow(() =>
    service.validateDateRange(start, sameTime, false, false),
  );
});
