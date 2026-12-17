export const SOCKET_SESSION = {
  revocationChannel: 'workspacehub:session-revoked',
  /** Per-service Socket.IO Redis channel prefix: services share Redis but never each other's sockets. */
  adapterKey: 'workspacehub:communication-service:socket.io',
  pollMilliseconds: 1000,
  sessionRoom: (sessionId: string) => 'session:' + sessionId,
  userRoom: (userId: string) => 'identity-user:' + userId,
} as const;
