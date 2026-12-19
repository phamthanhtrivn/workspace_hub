import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { ProjectQueryService } from "./project-query.service";
import { ProjectListQueryDto } from "./dto/project-list-query.dto";

function createQueryFixture() {
  const capturedWhere: Array<Record<string, unknown>> = [];
  const prisma = {
    $transaction: async <T>(ops: Array<Promise<T>>) => Promise.all(ops),
    project: {
      count: async ({ where }: { where: Record<string, unknown> }) => {
        capturedWhere.push(where);
        return 0;
      },
      findMany: async () => [],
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
