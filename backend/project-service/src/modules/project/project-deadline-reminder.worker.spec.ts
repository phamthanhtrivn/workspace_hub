import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ProjectDeadlineReminderWorker } from "./project-deadline-reminder.worker";
import { ProjectStatus } from "./project.enums";
import { KAFKA_EVENTS } from "../../common/constants/kafka.constants";

interface CandidateProject {
  id: string;
  name: string;
  icon: string | null;
  color: string | null;
  ownerId: string;
  status: string;
  archived: boolean;
  dueDate: Date | null;
  dueSoonNotifiedForDate: Date | null;
}

function createWorkerFixture(
  candidates: CandidateProject[],
  options: { claimCount?: number } = {},
) {
  const findManyCalls: unknown[] = [];
  const updateManyCalls: unknown[] = [];
  const enqueued: Array<{ event: Record<string, unknown>; tx: unknown }> = [];

  const tx = {
    project: {
      updateMany: async (args: unknown) => {
        updateManyCalls.push(args);
        return { count: options.claimCount ?? 1 };
      },
    },
  };

  const prisma = {
    project: {
      findMany: async (args: { where?: Record<string, unknown> }) => {
        findManyCalls.push(args);
        return candidates;
      },
    },
    $transaction: async <T>(op: (t: typeof tx) => Promise<T>) => op(tx),
  };

  const outbox = {
    enqueueNotification: async (
      event: Record<string, unknown>,
      db: unknown,
    ) => {
      enqueued.push({ event, tx: db });
    },
  };

  const config = {
    projectDeadlineReminderIntervalMs: 900_000,
  };

  const worker = new ProjectDeadlineReminderWorker(
    prisma as never,
    outbox as never,
    config as never,
  );

  return { worker, findManyCalls, updateManyCalls, enqueued, tx };
}

test("notifies owner for active/on-hold projects due within 7 days and marks dueSoonNotifiedForDate", async () => {
  const now = new Date("2026-12-19T03:00:00.000Z"); // 10:00 in Asia/Ho_Chi_Minh (2026-12-19)
  const dueIn7Days = new Date("2026-12-26T00:00:00.000Z");
  const dueToday = new Date("2026-12-19T00:00:00.000Z");

  const f = createWorkerFixture([
    {
      id: "proj-1",
      name: "Launch Web",
      icon: "rocket",
      color: "#3b82f6",
      ownerId: "owner-1",
      status: ProjectStatus.ACTIVE,
      archived: false,
      dueDate: dueIn7Days,
      dueSoonNotifiedForDate: null,
    },
    {
      id: "proj-2",
      name: "Hold Ops",
      icon: null,
      color: null,
      ownerId: "owner-2",
      status: ProjectStatus.ON_HOLD,
      archived: false,
      dueDate: dueToday,
      dueSoonNotifiedForDate: null,
    },
  ]);

  const count = await f.worker.processDueSoonProjects(now);
  assert.equal(count, 2);
  assert.equal(f.enqueued.length, 2);
  assert.equal(f.updateManyCalls.length, 2);

  const first = f.enqueued[0].event;
  assert.equal(first.recipientId, "owner-1");
  assert.equal(first.type, KAFKA_EVENTS.NOTIFICATION.PROJECT_DUE_SOON);
  assert.equal(first.link, "/projects/proj-1");
  assert.equal(f.enqueued[0].tx, f.tx);
  assert.deepEqual(first.metadata, {
    projectId: "proj-1",
    projectName: "Launch Web",
    projectIcon: "rocket",
    projectColor: "#3b82f6",
    dueDate: dueIn7Days.toISOString(),
    daysRemaining: 7,
  });

  const second = f.enqueued[1].event;
  assert.equal((second.metadata as Record<string, unknown>).daysRemaining, 0);
});

test("queries only non-archived ACTIVE/ON_HOLD projects within [todayStart, todayStart + 7 days] and skips out-of-window or completed/archived", async () => {
  const now = new Date("2026-12-19T03:00:00.000Z");
  const f = createWorkerFixture([
    {
      id: "proj-past",
      name: "Past",
      icon: null,
      color: null,
      ownerId: "owner-1",
      status: ProjectStatus.ACTIVE,
      archived: false,
      dueDate: new Date("2026-12-18T00:00:00.000Z"),
      dueSoonNotifiedForDate: null,
    },
    {
      id: "proj-far",
      name: "Far",
      icon: null,
      color: null,
      ownerId: "owner-1",
      status: ProjectStatus.ACTIVE,
      archived: false,
      dueDate: new Date("2026-12-27T00:00:00.000Z"),
      dueSoonNotifiedForDate: null,
    },
    {
      id: "proj-done",
      name: "Done",
      icon: null,
      color: null,
      ownerId: "owner-1",
      status: ProjectStatus.COMPLETED,
      archived: false,
      dueDate: new Date("2026-12-22T00:00:00.000Z"),
      dueSoonNotifiedForDate: null,
    },
    {
      id: "proj-arch",
      name: "Arch",
      icon: null,
      color: null,
      ownerId: "owner-1",
      status: ProjectStatus.ACTIVE,
      archived: true,
      dueDate: new Date("2026-12-22T00:00:00.000Z"),
      dueSoonNotifiedForDate: null,
    },
  ]);

  const count = await f.worker.processDueSoonProjects(now);
  assert.equal(count, 0);
  assert.equal(f.enqueued.length, 0);

  const query = f.findManyCalls[0] as { where: Record<string, unknown> };
  assert.equal(query.where.archived, false);
  assert.deepEqual(query.where.status, {
    in: [ProjectStatus.ACTIVE, ProjectStatus.ON_HOLD],
  });
});

test("does not enqueue duplicate when already notified for same dueDate or claim fails", async () => {
  const now = new Date("2026-12-19T03:00:00.000Z");
  const due = new Date("2026-12-24T00:00:00.000Z");

  const fAlready = createWorkerFixture([
    {
      id: "proj-1",
      name: "Same Due",
      icon: null,
      color: null,
      ownerId: "owner-1",
      status: ProjectStatus.ACTIVE,
      archived: false,
      dueDate: due,
      dueSoonNotifiedForDate: new Date("2026-12-24T00:00:00.000Z"),
    },
  ]);
  assert.equal(await fAlready.worker.processDueSoonProjects(now), 0);
  assert.equal(fAlready.updateManyCalls.length, 0);
  assert.equal(fAlready.enqueued.length, 0);

  const fRace = createWorkerFixture(
    [
      {
        id: "proj-1",
        name: "Race",
        icon: null,
        color: null,
        ownerId: "owner-1",
        status: ProjectStatus.ACTIVE,
        archived: false,
        dueDate: due,
        dueSoonNotifiedForDate: null,
      },
    ],
    { claimCount: 0 },
  );
  assert.equal(await fRace.worker.processDueSoonProjects(now), 0);
  assert.equal(fRace.updateManyCalls.length, 1);
  assert.equal(fRace.enqueued.length, 0);
});

test("re-notifies when dueDate changes after a previous notification", async () => {
  const now = new Date("2026-12-19T03:00:00.000Z");
  const newDue = new Date("2026-12-25T00:00:00.000Z");
  const oldDue = new Date("2026-12-20T00:00:00.000Z");

  const f = createWorkerFixture([
    {
      id: "proj-1",
      name: "Rescheduled",
      icon: null,
      color: null,
      ownerId: "owner-1",
      status: ProjectStatus.ACTIVE,
      archived: false,
      dueDate: newDue,
      dueSoonNotifiedForDate: oldDue,
    },
  ]);

  const count = await f.worker.processDueSoonProjects(now);
  assert.equal(count, 1);
  assert.equal(f.enqueued.length, 1);
});
