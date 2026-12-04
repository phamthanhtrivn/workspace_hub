"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAppSelector } from "@/store/store";
import { isUserAwayFromPage } from "@/lib/page-attention";
import { ChatEvent } from "@/features/chat/api/chat.events";
import { socketService } from "@/features/chat/api/chat-socket.service";
import { AI_BOT, isAiBot } from "@/features/chat/constants/chat-identity";
import { ChatQueryKey, ChatQueryRoot } from "@/features/chat/types/chat.constant";
import {
  ChatMessageResponse,
  ConversationResponse,
  ThreadFollowerResponse,
} from "@/features/chat/types/chat.types";
import { useNotificationAlertPreference } from "@/features/user-setting/hooks/useNotificationAlertPreference";
import { ALERT_TITLE } from "../constants/notification-alert.constants";
import { useFlashingDocumentTitle } from "../hooks/useFlashingDocumentTitle";
import { playMessageSound } from "../utils/notification-alert.utils";

type DirectMessagesCache = {
  directMessages?: ConversationResponse[];
  data?: ConversationResponse[];
};

type ChannelsCache = {
  channels?: ConversationResponse[];
};

function isFollowedBy(follower: ThreadFollowerResponse, userId: string) {
  return typeof follower === "string" ? follower === userId : follower.userId === userId;
}

function getSenderName(message: ChatMessageResponse, conversation?: ConversationResponse) {
  if (isAiBot(message.senderId, message.type)) return AI_BOT.name;
  const profileName = message.senderProfile?.fullName;
  if (profileName) return profileName;
  const member = conversation?.members?.find((item) => item.userId === message.senderId);
  return member?.nickname || member?.profile?.fullName || ALERT_TITLE.fallbackSender;
}

export default function ChatMessageAlertManager() {
  const { accessToken, userId: currentUserId } = useAppSelector(
    (state) => state.auth,
  );
  const activeConversationId = useAppSelector(
    (state) => state.chat.activeChatId,
  );
  const activeConversationIdRef = useRef<string | null>(null);
  const queryClient = useQueryClient();
  const titleAlert = useFlashingDocumentTitle(ALERT_TITLE.newMessage);
  const shouldRunNotificationAlert = useNotificationAlertPreference();

  useEffect(() => {
    activeConversationIdRef.current = activeConversationId || null;
    if (activeConversationId) {
      titleAlert.reset();
    }
  }, [activeConversationId, titleAlert]);

  useEffect(() => {
    if (!accessToken || !currentUserId) return;

    const socket =
      socketService.connect(accessToken);

    const handleNewMessage = (message: ChatMessageResponse) => {
      const messageConversationId = message.conversationId ?? message.channelId;

      if (!messageConversationId || message.senderId === currentUserId) return;
      if (message.recalled) return;

      // Looking at this exact conversation in a focused tab needs no alert.
      const isViewingConversation =
        messageConversationId === activeConversationIdRef.current &&
        !isUserAwayFromPage();
      if (isViewingConversation) return;

      const cachedDirectData = queryClient.getQueryData<DirectMessagesCache>([
        ChatQueryKey.DIRECT_MESSAGES,
        currentUserId,
      ]);
      const conversations =
        cachedDirectData?.directMessages || cachedDirectData?.data || [];
      const channels = queryClient
        .getQueriesData<ChannelsCache>({ queryKey: [ChatQueryRoot.CHANNELS] })
        .flatMap(([, data]) => data?.channels ?? []);
      const conversation =
        conversations.find((item) => item.id === messageConversationId) ||
        channels.find((item) => item.id === messageConversationId);
      const currentMember = conversation?.members?.find(
        (member) => member.userId === currentUserId,
      );
      const isMuted = currentMember?.muted || false;
      const isMentioned = Boolean(
        message.mentions?.includes(currentUserId) ||
          message.mentions?.includes("all"),
      );

      // Thread replies only alert followers of that thread, or when mentioned.
      if (message.threadParentId) {
        const isFollowing = message.threadFollowers?.some((follower) =>
          isFollowedBy(follower, currentUserId),
        );
        if (!isFollowing && !isMentioned) return;
      }

      if (!shouldRunNotificationAlert || (isMuted && !isMentioned)) return;

      const senderName = getSenderName(message, conversation);
      const title = isMentioned
        ? ALERT_TITLE.mention(senderName)
        : message.channelId && conversation?.name
          ? ALERT_TITLE.channelMessage(senderName, conversation.name)
          : ALERT_TITLE.directMessage(senderName);

      playMessageSound();
      titleAlert.increment(title);
    };

    socket.on(ChatEvent.NEW_MESSAGE, handleNewMessage);
    return () => {
      socket.off(ChatEvent.NEW_MESSAGE, handleNewMessage);
    };
  }, [
    accessToken,
    currentUserId,
    queryClient,
    shouldRunNotificationAlert,
    titleAlert,
  ]);

  return null;
}
