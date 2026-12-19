import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { ProjectQueryService } from "./project-query.service";
import { ProjectListQueryDto } from "./dto/project-list-query.dto";

function createQueryFixture(
  projects: Array<{
    id: string;
    name: string;
    ownerId: string;
    status: string;
    archived: boolean;
    createdAt: Date;
    updatedAt: Date | null;
    membersByUser?: Record<string, Date | null>;
  }> = [],
) {
  const capturedWhere: Array<Record<string, unknown>> = [];
  const prisma = {
    project: {
      findMany: async (args: {
        where: Record<string, unknown>;
        select?: Record<string, unknown>;
      }) => {
        if (args.select) {
          capturedWhere.push(args.where);
          const memberFilter = (
            args.select.members as { where?: { userId?: string } } | undefined
          )?.where;
          const userId = memberFilter?.userId;
          return projects.map((project) => ({
            id: project.id,
            createdAt: project.createdAt,
            updatedAt: project.updatedAt,
            members:
              userId && project.membersByUser && userId in project.membersByUser
                ? [{ lastActivityAt: project.membersByUser[userId] }]
                : [],
          }));
        }
        const ids = (args.where.id as { in?: string[] } | undefined)?.in ?? [];
        return projects
          .filter((project) => ids.includes(project.id))
          .map((project) => ({
            ...project,
            color: "#6366f1",
            icon: "📁",
            description: null,
            startDate: null,
            dueDate: null,
            setting: null,
          }));
      },
    },
    task: { groupBy: async () => [] },
  };
  const service = new ProjectQueryService(
    prisma as never,
    { getProfilesByUserIds: async () => new Map() } as never,
    {} as never,
  );
  return { service, capturedWhere };
}

test("ProjectQueryService.findAll applies startDate and dueDate range filters in Asia/Ho_Chi_Minh", async () => {
  const f = createQueryFixture();
  const query = Object.assign(new ProjectListQueryDto(), {
    startDateFrom: "2026-12-01",
    startDateTo: "2026-12-10",
    dueDateFrom: "2026-12-15",
    dueDateTo: "2026-12-31",
  });

  await f.service.findAll("user-1", query);

  const where = f.capturedWhere[0];
  assert.deepEqual(where.startDate, {
    gte: new Date("2026-12-01T00:00:00.000+07:00"),
    lte: new Date("2026-12-10T23:59:59.999+07:00"),
  });
  assert.deepEqual(where.dueDate, {
    gte: new Date("2026-12-15T00:00:00.000+07:00"),
    lte: new Date("2026-12-31T23:59:59.999+07:00"),
  });
});

test("ProjectQueryService.findAll throws BadRequestException when startDateFrom > startDateTo or dueDateFrom > dueDateTo", async () => {
  const f = createQueryFixture();

  await assert.rejects(
    f.service.findAll(
      "user-1",
      Object.assign(new ProjectListQueryDto(), {
        startDateFrom: "2026-12-20",
        startDateTo: "2026-12-10",
      }),
    ),
    BadRequestException,
  );

  await assert.rejects(
    f.service.findAll(
      "user-1",
      Object.assign(new ProjectListQueryDto(), {
        dueDateFrom: "2026-12-25",
        dueDateTo: "2026-12-15",
      }),
    ),
    BadRequestException,
  );
});

test("ProjectQueryService.findAll sorts projects independently per user by lastActivityAt with fallback to updatedAt/createdAt", async () => {
  const t1 = new Date("2026-12-01T10:00:00.000Z");
  const t2 = new Date("2026-12-05T10:00:00.000Z");
  const t3 = new Date("2026-12-10T10:00:00.000Z");
  const t4 = new Date("2026-12-15T10:00:00.000Z");

  const f = createQueryFixture([
    {
      id: "project-a",
      name: "Project A",
      ownerId: "user-1",
      status: "ACTIVE",
      archived: false,
      createdAt: t1,
      updatedAt: t2,
      membersByUser: {
        "user-1": t4,
        "user-2": t1,
      },
    },
    {
      id: "project-b",
      name: "Project B",
      ownerId: "user-1",
      status: "ACTIVE",
      archived: false,
      createdAt: t1,
      updatedAt: t3,
      membersByUser: {
        "user-1": t2,
        "user-2": t4,
      },
    },
    {
      id: "project-c",
      name: "Project C",
      ownerId: "user-1",
      status: "ACTIVE",
      archived: false,
      createdAt: t1,
      updatedAt: t3,
      membersByUser: {
        "user-1": null,
        "user-2": null,
      },
    },
  ]);

  const user1Result = await f.service.findAll(
    "user-1",
    new ProjectListQueryDto(),
  );
  assert.deepEqual(
    user1Result.items.map((item) => item.id),
    ["project-a", "project-c", "project-b"],
  );
  assert.deepEqual(user1Result.items[0].lastActivityAt, t4);
  assert.deepEqual(user1Result.items[1].lastActivityAt, t3);
  assert.deepEqual(user1Result.items[2].lastActivityAt, t2);

  const user2Result = await f.service.findAll(
    "user-2",
    new ProjectListQueryDto(),
  );
  assert.deepEqual(
    user2Result.items.map((item) => item.id),
    ["project-b", "project-c", "project-a"],
  );
  assert.deepEqual(user2Result.items[0].lastActivityAt, t4);
  assert.deepEqual(user2Result.items[2].lastActivityAt, t1);
});
