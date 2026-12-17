import { ChatContextType } from "./chat.types";
import { MessageType } from "./chat.enums";

// ─── Pagination ────────────────────────────────────────────────────────────

export const MAX_UNREAD_COUNT = 99;
/** How long the "N unread messages" divider stays before fading out. */
export const UNREAD_DIVIDER_VISIBLE_MS = 5000;
export const UNREAD_DIVIDER_FADE_MS = 400;
export const CHAT_DEFAULT_STALE_TIME_MS = 1000 * 60 * 5;
export const CHAT_DEFAULT_MESSAGE_PAGE_SIZE = 20;
export const CHAT_CODE_COPY_FEEDBACK_MS = 2000;

// ─── Search / Debounce ─────────────────────────────────────────────────────

export const CHANNEL_MEMBER_SEARCH_DEBOUNCE_MS = 300;
export const CHAT_SIDEBAR_SEARCH_DEBOUNCE_MS = 300;
export const SPACE_MEMBER_SEARCH_DEBOUNCE_MS = 300;
export const CHANNEL_MEMBER_SEARCH_PAGE_SIZE = 500;
export const SPACE_MEMBER_SEARCH_PAGE_SIZE = 500;
export const DEFAULT_CHANNEL_NAME_LOCKED_MESSAGE =
  "Default channels cannot be renamed.";

// ─── Message Display Timing ────────────────────────────────────────────────

/** Khoảng cách thời gian tối đa (ms) để gom nhóm tin nhắn liên tiếp (5 phút). */
export const GROUP_MESSAGES_THRESHOLD_MS = 5 * 60 * 1000;

/** Khoảng cách thời gian tối thiểu (ms) để hiển thị time divider (6 giờ). */
export const TIME_BLOCK_THRESHOLD_MS = 6 * 60 * 60 * 1000;

/** Thời gian (ms) highlight một tin nhắn khi jump-to-message. */
export const JUMP_TO_MESSAGE_HIGHLIGHT_DURATION_MS = 1500;

/** Thời gian delay (ms) trước khi scroll sau khi tải thêm trang để jump-to. */
export const JUMP_TO_MESSAGE_SCROLL_DELAY_MS = 800;

/** Delay (ms) scroll xuống cuối sau khi gửi tin nhắn mới. */
export const SCROLL_TO_BOTTOM_DELAY_MS = 100;

// ─── Typing Indicator ──────────────────────────────────────────────────────

/** Thời gian (ms) tự động ẩn typing indicator nếu không nhận được sự kiện stop. */
export const TYPING_TIMEOUT_MS = 5000;

// ─── Quick Reactions ───────────────────────────────────────────────────────

/** Danh sách emoji quick-react hiển thị nhanh trên tin nhắn. */
export const QUICK_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "😡"] as const;

// ─── Avatar Display ────────────────────────────────────────────────────────

/**
 * Danh sách các MessageType không hiển thị avatar người gửi.
 * Dùng string array để tương thích ngược với các chỗ dùng msg.type (string).
 */
export const NO_AVATAR_TYPES: string[] = [
  MessageType.POLL,
  MessageType.NOTE,
  MessageType.SYSTEM,
  MessageType.EVENT,
];

// ─── Query Keys ────────────────────────────────────────────────────────────

export enum ChatQueryRoot {
  SPACES = "spaces",
  CHANNELS = "channels",
  DIRECT_MESSAGES = "direct-messages",
  DIRECT_MESSAGE_SEND_PERMISSION = "direct-message-send-permission",
  MESSAGES = "messages",
  CHANNEL_MEMBERS = "channel-members",
  SPACE_MEMBERS = "space-members",
  SPACE_MEMBER_CANDIDATES = "space-member-candidates",
  SPACE_INVITATIONS = "space-invitations",
  SPACE_DETAILS = "space-details",
  USER_PROFILE = "chat-user-profile",
  READ_RECEIPTS = "read-receipts",
  PINNED_MESSAGES_PREVIEW = "pinnedMessagesPreview",
  PINNED_MESSAGES_DETAIL = "pinnedMessagesDetail",
  MEDIA = "media",
  THREADS = "conversation-threads",
  FOLLOWED_THREADS = "followed-threads",
  THREAD_MESSAGES = "threadMessages",
  NOTES = "notes",
  POLLS = "polls",
}

export enum ChatQueryKey {
  DIRECT_MESSAGES = ChatQueryRoot.DIRECT_MESSAGES,
  DIRECT_CONVERSATIONS = ChatQueryRoot.DIRECT_MESSAGES,
}

export enum ChatScope {
  DIRECT = "direct",
  CHANNEL = "channel",
}

export const chatKeys = {
  allSpaces: () => [ChatQueryRoot.SPACES] as const,
  allChannels: () => [ChatQueryRoot.CHANNELS] as const,
  allDirectMessages: () => [ChatQueryRoot.DIRECT_MESSAGES] as const,
  allMessages: () => [ChatQueryRoot.MESSAGES] as const,
  allChannelMembers: () => [ChatQueryRoot.CHANNEL_MEMBERS] as const,
  allSpaceMembers: () => [ChatQueryRoot.SPACE_MEMBERS] as const,
  allSpaceMemberCandidates: () =>
    [ChatQueryRoot.SPACE_MEMBER_CANDIDATES] as const,
  spaceMemberCandidatesForSpace: (spaceId: string) =>
    [ChatQueryRoot.SPACE_MEMBER_CANDIDATES, spaceId] as const,
  spaceMemberCandidates: (
    spaceId: string,
    channelId: string | undefined,
    search: string,
    page: number,
  ) =>
    [
      ChatQueryRoot.SPACE_MEMBER_CANDIDATES,
      spaceId,
      channelId ?? null,
      search,
      page,
    ] as const,
  allSpaceInvitations: () => [ChatQueryRoot.SPACE_INVITATIONS] as const,
  allMedia: () => [ChatQueryRoot.MEDIA] as const,
  allPinnedMessagesPreview: () =>
    [ChatQueryRoot.PINNED_MESSAGES_PREVIEW] as const,
  allPinnedMessagesDetail: () =>
    [ChatQueryRoot.PINNED_MESSAGES_DETAIL] as const,
  allThreads: () => [ChatQueryRoot.THREADS] as const,
  allFollowedThreads: () => [ChatQueryRoot.FOLLOWED_THREADS] as const,
  allThreadMessages: () => [ChatQueryRoot.THREAD_MESSAGES] as const,
  spaces: (userId?: string | null) => [ChatQueryRoot.SPACES, userId] as const,
  unreadSummary: (userId?: string | null) =>
    [ChatQueryRoot.SPACES, "unread-summary", userId] as const,
  spaceDetails: (spaceId?: string | null) =>
    [ChatQueryRoot.SPACE_DETAILS, spaceId] as const,
  userProfile: (userId?: string | null) =>
    [ChatQueryRoot.USER_PROFILE, userId] as const,
  channels: (spaceId?: string | null, search?: string) =>
    search
      ? ([ChatQueryRoot.CHANNELS, spaceId, search] as const)
      : ([ChatQueryRoot.CHANNELS, spaceId] as const),
  directMessages: (userId?: string | null, search?: string) =>
    search
      ? ([ChatQueryKey.DIRECT_MESSAGES, userId, search] as const)
      : ([ChatQueryKey.DIRECT_MESSAGES, userId] as const),
  directMessageSendPermission: (
    conversationId?: string | null,
    userId?: string | null,
  ) =>
    [
      ChatQueryRoot.DIRECT_MESSAGE_SEND_PERMISSION,
      conversationId,
      userId,
    ] as const,
  messages: (
    chatType?: ChatContextType | null,
    chatId?: string | null,
    jumpTargetId?: string | null,
  ) =>
    [ChatQueryRoot.MESSAGES, chatType, chatId, jumpTargetId ?? null] as const,
  channelMembers: (channelId?: string | null, search?: string) =>
    [ChatQueryRoot.CHANNEL_MEMBERS, channelId, search ?? ""] as const,
  privateChannelMemberDirectory: (
    channelId: string,
    userId: string | null,
    ownerId: string | null | undefined,
    search: string,
    page: number,
  ) =>
    [
      ChatQueryRoot.CHANNEL_MEMBERS,
      channelId,
      "directory",
      userId,
      ownerId,
      search,
      page,
    ] as const,
  spaceMembers: (spaceId?: string | null, search?: string) =>
    [ChatQueryRoot.SPACE_MEMBERS, spaceId, search ?? ""] as const,
  spaceInvitations: (spaceId?: string | null) =>
    [ChatQueryRoot.SPACE_INVITATIONS, spaceId] as const,
  readReceipts: (chatType?: ChatContextType | null, chatId?: string | null) =>
    [ChatQueryRoot.READ_RECEIPTS, chatType, chatId] as const,
  pinnedMessagesPreview: (scope: ChatScope, chatId?: string | null) =>
    [ChatQueryRoot.PINNED_MESSAGES_PREVIEW, scope, chatId] as const,
  pinnedMessagesDetail: (scope: ChatScope, chatId?: string | null) =>
    [ChatQueryRoot.PINNED_MESSAGES_DETAIL, scope, chatId] as const,
  media: (scope: ChatScope, chatId?: string | null) =>
    [ChatQueryRoot.MEDIA, scope, chatId] as const,
  threads: (scope: ChatScope, chatId?: string | null) =>
    [ChatQueryRoot.THREADS, scope, chatId] as const,
  followedThreads: (userId?: string | null) =>
    [ChatQueryRoot.FOLLOWED_THREADS, userId] as const,
  threadMessages: (scope: ChatScope, messageId?: string | null) =>
    [ChatQueryRoot.THREAD_MESSAGES, scope, messageId] as const,
  notes: (chatId?: string | null) => [ChatQueryRoot.NOTES, chatId] as const,
  polls: (chatId?: string | null) => [ChatQueryRoot.POLLS, chatId] as const,
};

// ─── Sidebar Labels ────────────────────────────────────────────────────────

export enum ChatSidebarSection {
  THREADS = "Threads",
  DIRECT_MESSAGES = "Direct Messages (DMs)",
}
