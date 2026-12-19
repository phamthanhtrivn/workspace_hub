import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { NotificationType } from "@prisma/client";
import { SpaceNotificationEvent } from "./space-notification.event";
import type { SpaceInvitationNotificationHandler } from "./space-invitation-notification.service";
import type { NotificationService } from "../notification.service";
import { getNotificationCategoryWhere } from "../types/notification.types";

test("PROJECT_DUE_SOON without senderId reaches SpaceInvitationNotificationHandler", async () => {
  const received: Array<Record<string, unknown>> = [];
  const controller = new SpaceNotificationEvent(
    {
      handle: (payload: Record<string, unknown>) => {
        received.push(payload);
        return Promise.resolve();
      },
    } as unknown as SpaceInvitationNotificationHandler,
    {} as NotificationService,
  );

  await controller.handleSpaceInvitationNotificationEvent({
    recipientId: "owner-1",
    type: "PROJECT_DUE_SOON",
    title: 'Project "Alpha" is due soon',
    content: 'Project "Alpha" ends in 7 days.',
    link: "/projects/proj-1",
    metadata: {
      projectId: "proj-1",
      projectName: "Alpha",
      daysRemaining: 7,
    },
  });

  assert.equal(received.length, 1);
  assert.equal(received[0].type, "PROJECT_DUE_SOON");
  assert.equal(received[0].senderId, undefined);
});

test("PROJECT category includes NotificationType.PROJECT_DUE_SOON", () => {
  const where = getNotificationCategoryWhere("PROJECT");
  const types = (where.type as { in: NotificationType[] }).in;
  assert.ok(
    types.includes(
      (NotificationType as Record<string, NotificationType>).PROJECT_DUE_SOON,
    ),
  );
});
