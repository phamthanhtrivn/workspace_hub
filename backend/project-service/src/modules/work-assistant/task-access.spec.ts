import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { PrismaService } from "../../common/prisma/prisma.service";
import { WorkAssistantService } from "./work-assistant.service";

test("both task-detail reads constrain task, project, active membership and deletion", async () => {
  const seen: unknown[] = [];
  const prisma = {
    task: {
      findFirst: async ({ where }: { where: unknown }) => {
        seen.push(where);
        return null;
      },
    },
  } as unknown as PrismaService;
  const service = new WorkAssistantService(prisma);
  const scope = { userId: "reader", taskId: "selected", projectId: "project" };
  await assert.rejects(service.taskAccess(scope), ForbiddenException);
  await assert.rejects(service.taskDetail(scope), ForbiddenException);
  const expected = {
    id: scope.taskId,
    projectId: scope.projectId,
    deletedAt: null,
    project: {
      OR: [
        { ownerId: "reader" },
        { members: { some: { userId: "reader", status: "ACTIVE" } } },
      ],
    },
  };
  assert.deepEqual(seen, [expected, expected]);
});
