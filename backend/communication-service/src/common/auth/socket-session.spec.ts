import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import type { Server } from 'socket.io';
import {
  assertActiveSession,
  evictSessionCache,
  setSessionRevocationListenerActive,
} from './session-authorization';
import { emitWithActiveSessions } from './socket-session';

function withMockEnvAndFetch(
  fn: (calls: { count: number; setActive: (next: boolean) => void }) => Promise<void>,
) {
  return async () => {
    const originalFetch = globalThis.fetch;
    const prevUrl = process.env.USER_SERVICE_URL;
    const prevKey = process.env.COMMUNICATION_TO_USER_KEY;
    process.env.USER_SERVICE_URL = 'https://user-service.invalid';
    process.env.COMMUNICATION_TO_USER_KEY = 'test-key';
    let count = 0;
    let active = true;
    globalThis.fetch = async () => {
      count += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return new Response(JSON.stringify({ active }));
    };
    try {
      setSessionRevocationListenerActive(false);
      await fn({
        get count() {
          return count;
        },
        setActive: (next: boolean) => {
          active = next;
        },
      });
    } finally {
      setSessionRevocationListenerActive(false);
      globalThis.fetch = originalFetch;
      if (prevUrl === undefined) delete process.env.USER_SERVICE_URL;
      else process.env.USER_SERVICE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.COMMUNICATION_TO_USER_KEY;
      else process.env.COMMUNICATION_TO_USER_KEY = prevKey;
    }
  };
}

test(
  'assertActiveSession coalesces concurrent checks and skips cache when revocation listener is inactive',
  withMockEnvAndFetch(async (state) => {
    const identity = {
      sub: '11111111-1111-1111-1111-111111111111',
      sid: '22222222-2222-2222-2222-222222222222',
      exp: Math.floor(Date.now() / 1000) + 60,
    };

    await Promise.all([
      assertActiveSession(identity),
      assertActiveSession(identity),
      assertActiveSession(identity),
    ]);
    assert.equal(state.count, 1);

    await assertActiveSession(identity);
    assert.equal(state.count, 2);

    state.setActive(false);
    await assert.rejects(assertActiveSession(identity));
    assert.equal(state.count, 3);
  }),
);

test(
  'assertActiveSession caches when revocation listener is active and evicts on revocation or disconnect',
  withMockEnvAndFetch(async (state) => {
    const identity = {
      sub: '11111111-1111-1111-1111-111111111111',
      sid: '33333333-3333-3333-3333-333333333333',
      exp: Math.floor(Date.now() / 1000) + 60,
    };

    setSessionRevocationListenerActive(true);
    await assertActiveSession(identity);
    await assertActiveSession(identity);
    assert.equal(state.count, 1);

    evictSessionCache(identity.sub, identity.sid);
    await assertActiveSession(identity);
    assert.equal(state.count, 2);

    evictSessionCache(identity.sub);
    await assertActiveSession(identity);
    assert.equal(state.count, 3);

    setSessionRevocationListenerActive(false);
    state.setActive(false);
    await assert.rejects(assertActiveSession(identity));
    assert.equal(state.count, 4);
  }),
);

test(
  'emitWithActiveSessions deduplicates session checks across tabs and supports authorizeBatch',
  withMockEnvAndFetch(async (state) => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const delivered: string[] = [];
    const batchInputs: string[][] = [];

    const sockets = [
      {
        id: 's1',
        data: { sessionIdentity: { sub: 'u1', sid: 'sid-1', exp } },
        emit: () => delivered.push('s1'),
        disconnect: () => {},
      },
      {
        id: 's2',
        data: { sessionIdentity: { sub: 'u1', sid: 'sid-1', exp } },
        emit: () => delivered.push('s2'),
        disconnect: () => {},
      },
      {
        id: 's3',
        data: { sessionIdentity: { sub: 'u2', sid: 'sid-2', exp } },
        emit: () => delivered.push('s3'),
        disconnect: () => {},
      },
    ];
    const server = {
      in: () => ({ fetchSockets: async () => sockets }),
    } as unknown as Server;

    await emitWithActiveSessions(server, 'room-1', 'chat:message', {}, {
      authorizeBatch: async (userIds) => {
        batchInputs.push(userIds);
        return new Set(['u1']);
      },
    });

    assert.equal(state.count, 2);
    assert.deepEqual(batchInputs, [['u1', 'u2']]);
    assert.deepEqual(delivered, ['s1', 's2']);
  }),
);
