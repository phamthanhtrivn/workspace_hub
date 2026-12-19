import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BadRequestException,
  ConflictException,
  ValidationPipe,
} from "@nestjs/common";
import { ProjectMutationService } from "./project-mutation.service";
import { UpdateProjectDto } from "./dto/update-project.dto";
import { PROJECT_DATE_TIME_ZONE } from "./project.constants";
import { ProjectStatus } from "./project.enums";

function getTodayInHoChiMinh(): Date {
  const dateKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: PROJECT_DATE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return new Date(`${dateKey}T00:00:00.000Z`);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function createFixture(currentProject: Record<string, unknown> | null = null) {
  const createdPayloads: Array<Record<string, unknown>> = [];
  const updatedPayloads: Array<Record<string, unknown>> = [];
  const now = new Date();
  const baseProject = currentProject ?? {
    id: "project-1",
    name: "Alpha",
    color: "#000000",
    icon: "folder",
    description: null,
    status: ProjectStatus.ACTIVE,
    ownerId: "owner-1",
    archived: false,
    startDate: getTodayInHoChiMinh(),
    dueDate: null,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };

  const tx = {
    project: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createdPayloads.push(data);
        return {
          ...baseProject,
          ...data,
          members: [],
          _count: { tasks: 0 },
        };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        updatedPayloads.push(data);
        return {
          ...baseProject,
          ...data,
          version: (baseProject.version as number) + 1,
          members: [],
          _count: { tasks: 0 },
        };
      },
    },
    projectAccessSyncJob: {
      upsert: async () => ({}),
    },
  };

  const service = new ProjectMutationService(
    {
      $transaction: async (op: (t: typeof tx) => Promise<unknown>) => op(tx),
    } as never,
    {
      getProfileByUserId: async () => null,
    } as never,
    {
      requireOwner: async () => baseProject,
    } as never,
    {} as never,
  );

  return { service, createdPayloads, updatedPayloads, baseProject };
}

test("create() defaults startDate to today in Asia/Ho_Chi_Minh when omitted or null", async () => {
  const today = getTodayInHoChiMinh();
  const futureDue = addDays(today, 5).toISOString();

  const f1 = createFixture();
  await f1.service.create("owner-1", { name: "Default Omitted" });
  assert.equal(
    (f1.createdPayloads[0].startDate as Date).toISOString(),
    today.toISOString(),
  );

  const f2 = createFixture();
  await f2.service.create("owner-1", {
    name: "Default Null With DueDate",
    startDate: null,
    dueDate: futureDue,
  });
  assert.equal(
    (f2.createdPayloads[0].startDate as Date).toISOString(),
    today.toISOString(),
  );
  assert.equal(
    (f2.createdPayloads[0].dueDate as Date).toISOString(),
    new Date(futureDue).toISOString(),
  );
});

test("create() rejects startDate in the past, non-today startDate, and dueDate < startDate", async () => {
  const today = getTodayInHoChiMinh();
  const yesterday = addDays(today, -1).toISOString();
  const tomorrow = addDays(today, 1).toISOString();
  const f = createFixture();

  await assert.rejects(
    f.service.create("owner-1", { name: "Past", startDate: yesterday }),
    BadRequestException,
  );

  await assert.rejects(
    f.service.create("owner-1", { name: "Future", startDate: tomorrow }),
    BadRequestException,
  );

  await assert.rejects(
    f.service.create("owner-1", {
      name: "Inverted",
      dueDate: yesterday,
    }),
    ConflictException,
  );
});

test("update() updates dueDate and updatedAt, and allows updating dueDate on legacy project with null startDate", async () => {
  const today = getTodayInHoChiMinh();
  const futureDue = addDays(today, 10);

  const f1 = createFixture();
  await f1.service.update("owner-1", "project-1", {
    dueDate: futureDue.toISOString(),
  });
  assert.equal(
    (f1.updatedPayloads[0].dueDate as Date).toISOString(),
    futureDue.toISOString(),
  );
  assert.ok(f1.updatedPayloads[0].updatedAt instanceof Date);

  const fClear = createFixture();
  await fClear.service.update("owner-1", "project-1", { dueDate: null });
  assert.equal(fClear.updatedPayloads[0].dueDate, null);

  const fLegacy = createFixture({
    id: "legacy-1",
    name: "Legacy",
    color: "#000000",
    icon: "folder",
    description: null,
    status: ProjectStatus.ACTIVE,
    ownerId: "owner-1",
    archived: false,
    startDate: null,
    dueDate: null,
    version: 1,
    createdAt: today,
    updatedAt: today,
  });
  await fLegacy.service.update("owner-1", "legacy-1", {
    dueDate: futureDue.toISOString(),
  });
  assert.equal(
    (fLegacy.updatedPayloads[0].dueDate as Date).toISOString(),
    futureDue.toISOString(),
  );
});

test("update() rejects dueDate < today and dueDate < current.startDate, but allows keeping unchanged past dueDate", async () => {
  const today = getTodayInHoChiMinh();
  const yesterday = addDays(today, -1);
  const tenDaysAgo = addDays(today, -10);
  const tomorrow = addDays(today, 1);

  // Project started 10 days ago with endDate = tomorrow; updating endDate to yesterday must fail
  const fPastEnd = createFixture({
    id: "project-past-end",
    name: "Alpha",
    color: "#000000",
    icon: "folder",
    description: null,
    status: ProjectStatus.ACTIVE,
    ownerId: "owner-1",
    archived: false,
    startDate: tenDaysAgo,
    dueDate: tomorrow,
    version: 1,
    createdAt: tenDaysAgo,
    updatedAt: tenDaysAgo,
  });
  await assert.rejects(
    fPastEnd.service.update("owner-1", "project-past-end", {
      dueDate: yesterday.toISOString(),
    }),
    BadRequestException,
  );

  // Keeping an already-past dueDate unchanged while renaming succeeds
  const fOverdue = createFixture({
    id: "project-overdue",
    name: "Overdue",
    color: "#000000",
    icon: "folder",
    description: null,
    status: ProjectStatus.ACTIVE,
    ownerId: "owner-1",
    archived: false,
    startDate: tenDaysAgo,
    dueDate: yesterday,
    version: 1,
    createdAt: tenDaysAgo,
    updatedAt: tenDaysAgo,
  });
  await fOverdue.service.update("owner-1", "project-overdue", {
    name: "Renamed Overdue",
    dueDate: yesterday.toISOString(),
  });
  assert.equal(fOverdue.updatedPayloads[0].name, "Renamed Overdue");

  // Updating dueDate to before startDate (when startDate is in the future) fails with ConflictException
  const fFutureStart = createFixture({
    id: "project-future",
    name: "Future",
    color: "#000000",
    icon: "folder",
    description: null,
    status: ProjectStatus.ACTIVE,
    ownerId: "owner-1",
    archived: false,
    startDate: addDays(today, 5),
    dueDate: null,
    version: 1,
    createdAt: today,
    updatedAt: today,
  });
  await assert.rejects(
    fFutureStart.service.update("owner-1", "project-future", {
      dueDate: tomorrow.toISOString(),
    }),
    ConflictException,
  );
});

test("UpdateProjectDto rejects startDate via ValidationPipe forbidNonWhitelisted", async () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });

  await assert.rejects(
    pipe.transform(
      { name: "Valid", startDate: "2026-12-25" },
      { type: "body", metatype: UpdateProjectDto },
    ),
    BadRequestException,
  );
});
