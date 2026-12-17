import assert from "node:assert/strict";
import { test } from "node:test";
import { findUnreadDivider } from "./unread-divider";

const me = "me";
const at = (minute: number) => new Date(Date.UTC(2026, 11, 4, 10, minute)).toISOString();
const messages = [
  { id: "m1", senderId: "lan", createdAt: at(1) },
  { id: "m2", senderId: me, createdAt: at(2) },
  { id: "m3", senderId: "lan", createdAt: at(3) },
  { id: "m4", senderId: "minh", createdAt: at(4) },
  { id: "m5", senderId: "lan", createdAt: at(5) },
];

test("divider sits above the first message after the read marker", () => {
  assert.deepEqual(
    findUnreadDivider(messages, { currentUserId: me, lastReadMessageId: "m3" }),
    { messageId: "m4", count: 2 },
  );
});

test("no divider when everything is read", () => {
  assert.equal(findUnreadDivider(messages, { currentUserId: me, lastReadMessageId: "m5" }), null);
});

test("own replies reset the unread run", () => {
  assert.deepEqual(
    findUnreadDivider(messages, { currentUserId: me, lastReadMessageId: "m1" }),
    { messageId: "m3", count: 3 },
  );
});

test("threads use the last read time", () => {
  assert.deepEqual(
    findUnreadDivider(messages, { currentUserId: me, lastReadAt: at(4) }),
    { messageId: "m5", count: 1 },
  );
});

test("falls back to the unread count when the marker is not loaded", () => {
  assert.deepEqual(
    findUnreadDivider(messages, { currentUserId: me, lastReadMessageId: "older", unreadCount: 2 }),
    { messageId: "m4", count: 2 },
  );
  assert.equal(findUnreadDivider(messages, { currentUserId: me, unreadCount: 0 }), null);
});
