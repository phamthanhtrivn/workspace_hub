export type UnreadDividerMessage = {
  id: string;
  senderId: string;
  createdAt: string;
  type?: string;
};

export type UnreadReadState = {
  currentUserId: string | null | undefined;
  /** Last message the user had read (channels and DMs). */
  lastReadMessageId?: string | null;
  /** Last time the user read the conversation (threads). */
  lastReadAt?: string | null;
  /** Server unread counter, used when the read marker is not in the loaded page. */
  unreadCount?: number | null;
};

export type UnreadDividerPosition = {
  /** Oldest unread message: the divider is drawn right above it. */
  messageId: string;
  count: number;
};

function isFromOthers(message: UnreadDividerMessage, currentUserId: string) {
  return message.senderId !== currentUserId && message.type !== "SYSTEM";
}

/**
 * Finds where the "N unread messages" divider goes, using messages ordered
 * oldest first. Returns null when everything is already read.
 */
export function findUnreadDivider(
  messagesOldestFirst: UnreadDividerMessage[],
  readState: UnreadReadState,
): UnreadDividerPosition | null {
  const { currentUserId, lastReadMessageId, lastReadAt, unreadCount } = readState;
  if (!currentUserId || messagesOldestFirst.length === 0) return null;

  let unread: UnreadDividerMessage[] | null = null;
  const readIndex = lastReadMessageId
    ? messagesOldestFirst.findIndex((message) => message.id === lastReadMessageId)
    : -1;

  if (readIndex >= 0) {
    unread = messagesOldestFirst.slice(readIndex + 1);
  } else if (lastReadAt) {
    const readTime = new Date(lastReadAt).getTime();
    if (!Number.isNaN(readTime)) {
      unread = messagesOldestFirst.filter(
        (message) => new Date(message.createdAt).getTime() > readTime,
      );
    }
  }

  if (unread) {
    const fromOthers = unread.filter((message) => isFromOthers(message, currentUserId));
    // Replying yourself means you have already seen what came before.
    const lastOwnIndex = unread.findLastIndex((message) => !isFromOthers(message, currentUserId));
    const afterOwnReply = lastOwnIndex >= 0
      ? unread.slice(lastOwnIndex + 1).filter((message) => isFromOthers(message, currentUserId))
      : fromOthers;
    if (afterOwnReply.length === 0) return null;
    return { messageId: afterOwnReply[0].id, count: afterOwnReply.length };
  }

  // Read marker unknown or older than the loaded page: fall back to the server count.
  if (!unreadCount || unreadCount <= 0) return null;
  const fromOthers = messagesOldestFirst.filter((message) => isFromOthers(message, currentUserId));
  if (fromOthers.length === 0) return null;
  const count = Math.min(unreadCount, fromOthers.length);
  return { messageId: fromOthers[fromOthers.length - count].id, count };
}
