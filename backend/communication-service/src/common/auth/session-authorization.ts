import { SESSION_AUTH_CODE, SessionAuthError } from './session-errors';

export const SESSION_AUTHORIZATION_PATH =
  '/api/users/internal/sessions/authorize';
const AUTHORIZATION_TIMEOUT_MS = 5_000;
const SESSION_CACHE_TTL_MS = 15_000;
const MAX_SESSION_CACHE_ENTRIES = 10_000;

export interface SessionIdentity {
  sub: string;
  sid: string;
  exp: number;
}

let revocationListenerActive = false;
let cacheGeneration = 0;
const activeSessionCache = new Map<string, number>();
const inflightSessionChecks = new Map<string, Promise<void>>();

function sessionKey(userId: string, sessionId: string): string {
  return `${userId}:${sessionId}`;
}

function pruneExpiredCacheEntries(now: number): void {
  if (activeSessionCache.size < MAX_SESSION_CACHE_ENTRIES) return;
  for (const [key, expiresAt] of activeSessionCache) {
    if (expiresAt <= now) {
      activeSessionCache.delete(key);
    }
  }
  if (activeSessionCache.size >= MAX_SESSION_CACHE_ENTRIES) {
    activeSessionCache.clear();
  }
}

export function setSessionRevocationListenerActive(active: boolean): void {
  revocationListenerActive = active;
  if (!active) {
    cacheGeneration += 1;
    activeSessionCache.clear();
  }
}

export function isSessionRevocationListenerActive(): boolean {
  return revocationListenerActive;
}

export function evictSessionCache(userId: string, sessionId?: string): void {
  cacheGeneration += 1;
  if (sessionId) {
    const key = sessionKey(userId, sessionId);
    activeSessionCache.delete(key);
    inflightSessionChecks.delete(key);

    return;
  }
  const prefix = `${userId}:`;
  for (const key of activeSessionCache.keys()) {
    if (key.startsWith(prefix)) activeSessionCache.delete(key);
  }
  for (const key of inflightSessionChecks.keys()) {
    if (key.startsWith(prefix)) inflightSessionChecks.delete(key);
  }
}

async function verifySessionWithUserService(
  identity: SessionIdentity,
): Promise<void> {
  const baseUrl = process.env.USER_SERVICE_URL;
  const key = process.env.COMMUNICATION_TO_USER_KEY;
  if (!baseUrl || !key?.trim())
    throw new SessionAuthError(SESSION_AUTH_CODE.AUTH_CONFIGURATION_ERROR);
  let url: URL;
  try {
    url = new URL(SESSION_AUTHORIZATION_PATH, baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new Error('Invalid authorization protocol');
  } catch {
    throw new SessionAuthError(SESSION_AUTH_CODE.AUTH_CONFIGURATION_ERROR);
  }
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-service-key': key,
      },
      body: JSON.stringify({ userId: identity.sub, sessionId: identity.sid }),
      signal: AbortSignal.timeout(AUTHORIZATION_TIMEOUT_MS),
      redirect: 'error',
    });
  } catch {
    throw new SessionAuthError(SESSION_AUTH_CODE.AUTH_SERVICE_UNAVAILABLE);
  }
  if (response.status === 401 || response.status === 403)
    throw new SessionAuthError(SESSION_AUTH_CODE.AUTH_CONFIGURATION_ERROR);
  if (!response.ok)
    throw new SessionAuthError(SESSION_AUTH_CODE.AUTH_SERVICE_UNAVAILABLE);
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new SessionAuthError(SESSION_AUTH_CODE.AUTH_SERVICE_UNAVAILABLE);
  }
  if (
    !result ||
    typeof result !== 'object' ||
    !('active' in result) ||
    typeof result.active !== 'boolean'
  ) {
    throw new SessionAuthError(SESSION_AUTH_CODE.AUTH_SERVICE_UNAVAILABLE);
  }
  if (!result.active)
    throw new SessionAuthError(SESSION_AUTH_CODE.SESSION_REVOKED);
}

export async function assertActiveSession(
  identity: SessionIdentity,
): Promise<void> {
  // Only identities verified by the JWT verifier reach this boundary.
  const now = Date.now();
  if (identity.exp * 1000 <= now)
    throw new SessionAuthError(SESSION_AUTH_CODE.TOKEN_EXPIRED);

  const key = sessionKey(identity.sub, identity.sid);
  if (revocationListenerActive) {
    const cachedUntil = activeSessionCache.get(key);
    if (cachedUntil !== undefined) {
      if (cachedUntil > now) return;
      activeSessionCache.delete(key);
    }
  }

  const inflight = inflightSessionChecks.get(key);
  if (inflight) return inflight;

  const startGeneration = cacheGeneration;
  const checkPromise = verifySessionWithUserService(identity)
    .then(() => {
      if (revocationListenerActive && cacheGeneration === startGeneration) {
        const writeNow = Date.now();
        pruneExpiredCacheEntries(writeNow);
        activeSessionCache.set(
          key,
          Math.min(writeNow + SESSION_CACHE_TTL_MS, identity.exp * 1000),
        );
      }
    })
    .catch((error: unknown) => {
      activeSessionCache.delete(key);
      throw error;
    })
    .finally(() => {
      if (inflightSessionChecks.get(key) === checkPromise) {
        inflightSessionChecks.delete(key);
      }
    });

  inflightSessionChecks.set(key, checkPromise);

  return checkPromise;
}
