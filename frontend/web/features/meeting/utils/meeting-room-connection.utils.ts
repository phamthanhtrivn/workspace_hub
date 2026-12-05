import { DisconnectReason } from "livekit-client";

export const MeetingDisconnectOutcome = {
  /** The media server was never reached: stay on the page and explain why. */
  CONNECTION_FAILED: "CONNECTION_FAILED",
  /** Expected exits (leave, end, removal): return to the meetings list quietly. */
  EXIT: "EXIT",
  /** This account opened the meeting somewhere else, which replaced this session. */
  REPLACED: "REPLACED",
  /** An established session dropped for an unexpected reason. */
  LOST: "LOST",
} as const;

export type MeetingDisconnectOutcome =
  (typeof MeetingDisconnectOutcome)[keyof typeof MeetingDisconnectOutcome];

const EXPECTED_EXIT_REASONS: ReadonlySet<DisconnectReason> = new Set([
  DisconnectReason.CLIENT_INITIATED,
  DisconnectReason.PARTICIPANT_REMOVED,
  DisconnectReason.ROOM_DELETED,
  DisconnectReason.ROOM_CLOSED,
]);

export function resolveMeetingDisconnect(input: {
  hasConnected: boolean;
  reason?: DisconnectReason;
}): MeetingDisconnectOutcome {
  if (input.reason === DisconnectReason.CLIENT_INITIATED)
    return MeetingDisconnectOutcome.EXIT;
  if (!input.hasConnected) return MeetingDisconnectOutcome.CONNECTION_FAILED;
  if (input.reason === DisconnectReason.DUPLICATE_IDENTITY)
    return MeetingDisconnectOutcome.REPLACED;
  if (input.reason !== undefined && EXPECTED_EXIT_REASONS.has(input.reason))
    return MeetingDisconnectOutcome.EXIT;

  return MeetingDisconnectOutcome.LOST;
}
