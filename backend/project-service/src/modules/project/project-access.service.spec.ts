import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConflictException } from '@nestjs/common';
import { ProjectAccessService } from './project-access.service';
import { ProjectStatus } from './project.enums';

function createAccessService(project: {
  id: string;
  ownerId: string;
  status: ProjectStatus;
  archived: boolean;
}) {
  const prisma = {
    project: {
      findUnique: async () => ({ ...project, setting: null }),
    },
    projectMember: {
      findUnique: async () => null,
    },
  };

  return new ProjectAccessService(prisma as never);
}

test('requireCanCreateTask allows ACTIVE projects and blocks ARCHIVED, ON_HOLD, and COMPLETED projects', async () => {
  const active = createAccessService({
    id: 'p-active',
    ownerId: 'owner-1',
    status: ProjectStatus.ACTIVE,
    archived: false,
  });
  await assert.doesNotReject(active.requireCanCreateTask('owner-1', 'p-active'));

  const onHold = createAccessService({
    id: 'p-hold',
    ownerId: 'owner-1',
    status: ProjectStatus.ON_HOLD,
    archived: false,
  });
  await assert.rejects(
    onHold.requireCanCreateTask('owner-1', 'p-hold'),
    ConflictException,
  );

  const completed = createAccessService({
    id: 'p-done',
    ownerId: 'owner-1',
    status: ProjectStatus.COMPLETED,
    archived: false,
  });
  await assert.rejects(
    completed.requireCanCreateTask('owner-1', 'p-done'),
    ConflictException,
  );

  const archived = createAccessService({
    id: 'p-arch',
    ownerId: 'owner-1',
    status: ProjectStatus.ARCHIVED,
    archived: true,
  });
  await assert.rejects(
    archived.requireCanCreateTask('owner-1', 'p-arch'),
    ConflictException,
  );
});
