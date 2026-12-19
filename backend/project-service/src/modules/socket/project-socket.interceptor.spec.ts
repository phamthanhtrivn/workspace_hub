import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lastValueFrom, of } from 'rxjs';
import { ProjectSocketInterceptor } from './project-socket.interceptor';
import { ProjectMemberStatus } from '../project/project.enums';

function createContext(
  userId: string,
  params: Record<string, string> = {},
  body: Record<string, unknown> = {},
) {
  return {
    getType: () => 'http',
    getHandler: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({
        authenticatedUserId: userId,
        params,
        body,
      }),
    }),
  };
}

test('ProjectSocketInterceptor updates lastActivityAt only for the acting member and publishes socket event', async () => {
  const updateCalls: Array<Record<string, unknown>> = [];
  const publishedEvents: Array<Record<string, unknown>> = [];

  const prisma = {
    projectMember: {
      updateMany: async (args: Record<string, unknown>) => {
        updateCalls.push(args);

        return { count: 1 };
      },
    },
  };
  const publisher = {
    publish: (event: Record<string, unknown>) => {
      publishedEvents.push(event);
    },
  };
  const reflector = {
    get: () => ({ resource: 'TASK', action: 'UPDATED' }),
  };

  const interceptor = new ProjectSocketInterceptor(
    prisma as never,
    publisher as never,
    reflector as never,
  );
  const observable = await interceptor.intercept(
    createContext('actor-1', {
      projectId: 'project-1',
      taskId: 'task-1',
    }) as never,
    { handle: () => of({ data: { id: 'task-1', projectId: 'project-1' } }) },
  );

  const response = await lastValueFrom(observable);
  assert.deepEqual(response, {
    data: { id: 'task-1', projectId: 'project-1' },
  });
  assert.equal(updateCalls.length, 1);
  assert.deepEqual(updateCalls[0].where, {
    projectId: 'project-1',
    userId: 'actor-1',
    status: ProjectMemberStatus.ACTIVE,
  });
  assert.ok(
    (updateCalls[0].data as { lastActivityAt: unknown })
      .lastActivityAt instanceof Date,
  );
  assert.equal(publishedEvents.length, 1);
  assert.equal(publishedEvents[0].actorId, 'actor-1');
});

test('ProjectSocketInterceptor does not fail the mutation response if updating lastActivityAt throws', async () => {
  const publishedEvents: Array<Record<string, unknown>> = [];
  const prisma = {
    projectMember: {
      updateMany: async () => {
        throw new Error('temporary db issue');
      },
    },
  };
  const publisher = {
    publish: (event: Record<string, unknown>) => {
      publishedEvents.push(event);
    },
  };
  const reflector = {
    get: () => ({ resource: 'COMMENT', action: 'CREATED' }),
  };

  const interceptor = new ProjectSocketInterceptor(
    prisma as never,
    publisher as never,
    reflector as never,
  );
  const observable = await interceptor.intercept(
    createContext('actor-2', { projectId: 'project-2' }) as never,
    { handle: () => of({ data: { id: 'comment-1' } }) },
  );

  const response = await lastValueFrom(observable);
  assert.deepEqual(response, { data: { id: 'comment-1' } });
  assert.equal(publishedEvents.length, 1);
});
