import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import type { Server } from 'socket.io';
import { ChannelVisibility, MeetingParticipantStatus, MeetingStatus } from '@prisma/client';
import { ChannelAccessService } from '../../channel/access/channel-access.service';
import { SocketEventEmitter } from './socket-event-emitter';
import { SocketRoomService } from './socket-room.service';
import { MeetingEvent } from '../meeting/meeting-socket.events';

function withEnv(fn: () => Promise<void>) {
  return async () => {
    const originalFetch = globalThis.fetch;
    const prevUrl = process.env.USER_SERVICE_URL;
    const prevKey = process.env.COMMUNICATION_TO_USER_KEY;
    process.env.USER_SERVICE_URL = 'https://user-service.invalid';
    process.env.COMMUNICATION_TO_USER_KEY = 'test-key';
    globalThis.fetch = async () => new Response(JSON.stringify({ active: true }));
    try {
      await fn();
    } finally {
      globalThis.fetch = originalFetch;
      if (prevUrl === undefined) delete process.env.USER_SERVICE_URL;
      else process.env.USER_SERVICE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.COMMUNICATION_TO_USER_KEY;
      else process.env.COMMUNICATION_TO_USER_KEY = prevKey;
    }
  };
}

function makeServer(userIds: string[]) {
  const exp = Math.floor(Date.now() / 1000) + 60;
  const emitted: string[] = [];
  const sockets = userIds.map((userId, index) => ({
    id: `sock-${index}`,
    data: { sessionIdentity: { sub: userId, sid: `sid-${index}`, exp } },
    emit: () => emitted.push(userId),
    disconnect: () => {},
  }));
  const server = {
    in: () => ({ fetchSockets: async () => sockets }),
  } as unknown as Server;
  return { server, emitted };
}

test(
  'SocketEventEmitter batches meeting participant authorization into one findMany query',
  withEnv(async () => {
    let findManyCalls = 0;
    let findUniqueCalls = 0;
    const prisma = {
      meetingParticipant: {
        findMany: async ({ where }: { where: { userId: { in: string[] } } }) => {
          findManyCalls += 1;
          assert.deepEqual(where.userId.in.sort(), ['u1', 'u2', 'u3']);
          return [
            {
              userId: 'u1',
              status: MeetingParticipantStatus.JOINED,
              joinedAt: new Date(),
              meeting: { status: MeetingStatus.ACTIVE },
            },
            {
              userId: 'u2',
              status: MeetingParticipantStatus.LEFT,
              joinedAt: new Date(),
              meeting: { status: MeetingStatus.ENDED },
            },
            {
              userId: 'u3',
              status: MeetingParticipantStatus.REMOVED,
              joinedAt: new Date(),
              meeting: { status: MeetingStatus.ACTIVE },
            },
          ];
        },
        findUnique: async () => {
          findUniqueCalls += 1;
          return null;
        },
      },
    };
    const { server, emitted } = makeServer(['u1', 'u2', 'u3']);
    const emitter = new SocketEventEmitter(
      new SocketRoomService(),
      new ChannelAccessService(prisma as never),
      prisma as never,
    );
    emitter.bindServer(server);

    emitter.emitToRooms('meeting:m1', MeetingEvent.ENDED, { meetingId: 'm1' }, 'm1');
    await new Promise((resolve) => setTimeout(resolve, 30));

    assert.equal(findManyCalls, 1);
    assert.equal(findUniqueCalls, 0);
    assert.deepEqual(emitted, ['u1', 'u2']);
  }),
);

test(
  'SocketEventEmitter batches private channel and DM participant authorization',
  withEnv(async () => {
    let channelQueries = 0;
    let spaceMemberQueries = 0;
    let channelMemberQueries = 0;
    let dmQueries = 0;
    const prisma = {
      channel: {
        findUnique: async () => {
          channelQueries += 1;
          return {
            visibility: ChannelVisibility.PRIVATE,
            spaceId: 'space-1',
            space: { projectId: null },
          };
        },
      },
      spaceMember: {
        findMany: async () => {
          spaceMemberQueries += 1;
          return [{ userId: 'u1' }, { userId: 'u2' }];
        },
      },
      channelMember: {
        findMany: async () => {
          channelMemberQueries += 1;
          return [{ userId: 'u1' }];
        },
      },
      directConversationParticipant: {
        findMany: async () => {
          dmQueries += 1;
          return [{ userId: 'u2' }];
        },
      },
    };

    const channelServer = makeServer(['u1', 'u2', 'u3']);
    const emitter = new SocketEventEmitter(
      new SocketRoomService(),
      new ChannelAccessService(prisma as never),
      prisma as never,
    );
    emitter.bindServer(channelServer.server);
    emitter.emitToRooms('channel:c1', 'chat:message', { channelId: 'c1' });
    await new Promise((resolve) => setTimeout(resolve, 30));

    assert.equal(channelQueries, 1);
    assert.equal(spaceMemberQueries, 1);
    assert.equal(channelMemberQueries, 1);
    assert.deepEqual(channelServer.emitted, ['u1']);

    const dmServer = makeServer(['u1', 'u2']);
    emitter.bindServer(dmServer.server);
    emitter.emitToRooms('dm:d1', 'chat:message', { conversationId: 'd1' });
    await new Promise((resolve) => setTimeout(resolve, 30));

    assert.equal(dmQueries, 1);
    assert.deepEqual(dmServer.emitted, ['u2']);
  }),
);
