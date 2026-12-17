const parsedPollMs = Number.parseInt(
  process.env.SOCKET_SESSION_POLL_MS ?? '',
  10,
);
const configuredPollMs =
  Number.isFinite(parsedPollMs) && parsedPollMs > 0 ? parsedPollMs : undefined;

export const SOCKET_SESSION = {
  revocationChannel: 'workspacehub:session-revoked',
  /** Per-service Socket.IO Redis channel prefix: services share Redis but never each other's sockets. */
  adapterKey: 'workspacehub:communication-service:socket.io',
  pollMilliseconds: configuredPollMs ?? 5_000,
  revocationAwarePollMilliseconds: configuredPollMs ?? 30_000,
  sessionRoom: (sessionId: string) => 'session:' + sessionId,
  userRoom: (userId: string) => 'identity-user:' + userId,
} as const;
