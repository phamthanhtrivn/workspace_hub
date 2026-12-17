import {
  disconnectSessionSocket,
  logSessionError,
  socketHandshakeError,
  SessionAuthError,
  SESSION_AUTH_CODE,
} from './session-errors';
import { SOCKET_SESSION } from './socket-session.constants';
import type { Server, Socket } from 'socket.io';
import { verifyAccessClaims } from './access-token';
import {
  assertActiveSession,
  isSessionRevocationListenerActive,
  type SessionIdentity,
} from './session-authorization';

export type SocketAuthorizeFn = (userId: string) => Promise<void>;
export type SocketAuthorizeBatchFn = (
  userIds: string[],
) => Promise<Set<string>>;

export interface EmitWithActiveSessionsOptions {
  authorize?: SocketAuthorizeFn;
  authorizeBatch?: SocketAuthorizeBatchFn;
}

function getEffectivePollMilliseconds(): number {
  return isSessionRevocationListenerActive()
    ? SOCKET_SESSION.revocationAwarePollMilliseconds
    : SOCKET_SESSION.pollMilliseconds;
}

export function installSocketSessions(server: Server): void {
  server.use((client, next) => {
    void (async () => {
      const token: unknown =
        (client.handshake.auth as Record<string, unknown>)?.token ||
        client.handshake.query?.token ||
        client.handshake.headers.authorization?.match(
          /^Bearer\s+([^\s]+)$/i,
        )?.[1];
      const identity = verifyAccessClaims(token);
      await assertActiveSession(identity);
      (client.data as { sessionIdentity?: SessionIdentity }).sessionIdentity =
        identity;
      (client.data as { userId?: string }).userId = identity.sub;
      next();
    })().catch((error: unknown) => {
      logSessionError(error, 'handshake');
      next(socketHandshakeError(error));
    });
  });
  server.on('connection', (client: Socket) => {
    const identity = (client.data as { sessionIdentity: SessionIdentity })
      .sessionIdentity;
    if (!identity) {
      disconnectSessionSocket(
        client,
        new SessionAuthError(SESSION_AUTH_CODE.TOKEN_INVALID),
        'connection',
      );

      return;
    }
    void client.join([
      SOCKET_SESSION.sessionRoom(identity.sid),
      SOCKET_SESSION.userRoom(identity.sub),
    ]);
    const expiration = setTimeout(
      () =>
        disconnectSessionSocket(
          client,
          new SessionAuthError(SESSION_AUTH_CODE.TOKEN_EXPIRED),
          'expiration',
        ),
      Math.min(identity.exp * 1000 - Date.now(), 2147483647),
    );
    let pollTimer: NodeJS.Timeout | undefined;
    let checking = false;
    let disconnected = false;
    const schedulePoll = () => {
      if (disconnected) return;
      pollTimer = setTimeout(() => {
        void check();
      }, getEffectivePollMilliseconds());
      pollTimer.unref();
    };
    const check = async () => {
      if (checking || disconnected || !client.connected) return;
      checking = true;
      try {
        await assertActiveSession(identity);
        schedulePoll();
      } catch (error) {
        disconnectSessionSocket(client, error, 'poll');
      } finally {
        checking = false;
      }
    };
    schedulePoll();
    expiration.unref();
    client.use((_packet, next) => {
      void assertActiveSession(identity)
        .then(() => next())
        .catch((error: unknown) => {
          disconnectSessionSocket(client, error, 'packet');
          next(socketHandshakeError(error));
        });
    });
    client.once('disconnect', () => {
      disconnected = true;
      clearTimeout(expiration);
      if (pollTimer) clearTimeout(pollTimer);
    });
  });
}

export async function emitWithActiveSessions(
  server: Server | undefined,
  rooms: string | string[],
  event: string,
  payload: unknown,
  authorizeOrOptions?: SocketAuthorizeFn | EmitWithActiveSessionsOptions,
): Promise<void> {
  if (!server) return;
  const sockets = await server.in(rooms).fetchSockets();
  if (sockets.length === 0) return;

  const authorize =
    typeof authorizeOrOptions === 'function'
      ? authorizeOrOptions
      : authorizeOrOptions?.authorize;
  const authorizeBatch =
    typeof authorizeOrOptions === 'object' && authorizeOrOptions !== null
      ? authorizeOrOptions.authorizeBatch
      : undefined;

  const sessionGroups = new Map<
    string,
    { identity: SessionIdentity; sockets: typeof sockets }
  >();

  for (const socket of sockets) {
    const identity = (socket.data as { sessionIdentity?: SessionIdentity })
      .sessionIdentity;
    if (!identity) {
      disconnectSessionSocket(
        socket,
        new SessionAuthError(SESSION_AUTH_CODE.TOKEN_INVALID),
        'delivery',
      );
      continue;
    }
    const key = `${identity.sub}:${identity.sid}`;
    const existing = sessionGroups.get(key);
    if (existing) {
      existing.sockets.push(socket);
    } else {
      sessionGroups.set(key, { identity, sockets: [socket] });
    }
  }

  const activeSockets: Array<{
    socket: (typeof sockets)[number];
    userId: string;
  }> = [];

  await Promise.all(
    [...sessionGroups.values()].map(async ({ identity, sockets: group }) => {
      try {
        await assertActiveSession(identity);
      } catch (error) {
        for (const socket of group) {
          disconnectSessionSocket(socket, error, 'delivery');
        }

        return;
      }
      for (const socket of group) {
        activeSockets.push({ socket, userId: identity.sub });
      }
    }),
  );

  if (activeSockets.length === 0) return;

  const uniqueUserIds = [
    ...new Set(activeSockets.map((entry) => entry.userId)),
  ];
  let authorizedUserIds: Set<string> | null = null;

  if (authorizeBatch) {
    try {
      authorizedUserIds = await authorizeBatch(uniqueUserIds);
    } catch {
      return;
    }
  } else if (authorize) {
    authorizedUserIds = new Set<string>();
    await Promise.all(
      uniqueUserIds.map(async (userId) => {
        try {
          await authorize(userId);
          authorizedUserIds!.add(userId);
        } catch {
          return;
        }
      }),
    );
  }

  for (const { socket, userId } of activeSockets) {
    if (authorizedUserIds && !authorizedUserIds.has(userId)) continue;
    socket.emit(event, payload);
  }
}
