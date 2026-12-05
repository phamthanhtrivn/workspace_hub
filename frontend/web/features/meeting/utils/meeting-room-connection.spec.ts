import { test } from "node:test";
import assert from "node:assert/strict";
import { DisconnectReason } from "livekit-client";
import {
  MeetingDisconnectOutcome,
  resolveMeetingDisconnect,
} from "./meeting-room-connection.utils";

test("a signal failure before the first connection keeps the user on an error screen", () => {
  assert.equal(
    resolveMeetingDisconnect({ hasConnected: false }),
    MeetingDisconnectOutcome.CONNECTION_FAILED,
  );
  assert.equal(
    resolveMeetingDisconnect({
      hasConnected: false,
      reason: DisconnectReason.UNKNOWN_REASON,
    }),
    MeetingDisconnectOutcome.CONNECTION_FAILED,
  );
});

test("leaving on purpose exits quietly even before the room connected", () => {
  assert.equal(
    resolveMeetingDisconnect({
      hasConnected: false,
      reason: DisconnectReason.CLIENT_INITIATED,
    }),
    MeetingDisconnectOutcome.EXIT,
  );
  for (const reason of [
    DisconnectReason.ROOM_DELETED,
    DisconnectReason.PARTICIPANT_REMOVED,
  ]) {
    assert.equal(
      resolveMeetingDisconnect({ hasConnected: true, reason }),
      MeetingDisconnectOutcome.EXIT,
    );
  }
});

test("a session replaced by the same account elsewhere is reported, not hidden", () => {
  assert.equal(
    resolveMeetingDisconnect({
      hasConnected: true,
      reason: DisconnectReason.DUPLICATE_IDENTITY,
    }),
    MeetingDisconnectOutcome.REPLACED,
  );
});

test("unexpected drops after connecting are reported as a lost connection", () => {
  assert.equal(
    resolveMeetingDisconnect({
      hasConnected: true,
      reason: DisconnectReason.SIGNAL_CLOSE,
    }),
    MeetingDisconnectOutcome.LOST,
  );
  assert.equal(
    resolveMeetingDisconnect({ hasConnected: true }),
    MeetingDisconnectOutcome.LOST,
  );
});
