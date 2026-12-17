"use client";

import { useEffect } from "react";
import type { Socket } from "socket.io-client";
import { socketService } from "@/features/chat/api/chat-socket.service";
import { useAppSelector } from "@/store/store";
import {
  type ClientToServerMeetingEvents,
  type MeetingEndedPayload,
  type MeetingHostTransferredPayload,
  type MeetingChatNotificationPreferenceUpdatedPayload,
  type MeetingParticipantJoinedPayload,
  type MeetingParticipantLeftPayload,
  type MeetingMessageReadPayload,
  type MeetingScreenShareStartedPayload,
  type MeetingScreenShareStoppedPayload,
  type MeetingStatusUpdatedPayload,
  MeetingSocketEvent,
  type MeetingJoinRequestUpdatedPayload,
  type MeetingParticipantRemovedPayload,
  type MeetingParticipantUpdatedPayload,
  type MeetingRoomReactionPayload,
  type ServerToClientMeetingEvents,
} from "../types/meeting-socket.types";
import type {
  MeetingHistoryBulkVisibilityResponse,
  MeetingHistoryVisibilityResponse,
  MeetingMessageResponse,
} from "../types/meeting.types";

interface MeetingSocketOptions {
  onHistoryVisibilityUpdated?: (
    payload:
      MeetingHistoryVisibilityResponse | MeetingHistoryBulkVisibilityResponse,
  ) => void;
  // Only the join flow and room lifecycle own room membership. Child panels share it.
  meetingId?: string | null;
  onStatusUpdated?: (payload: MeetingStatusUpdatedPayload) => void;
  onMeetingStarted?: (payload: MeetingStatusUpdatedPayload) => void;
  onReconnect?: () => void;
  onMeetingEnded?: (payload: MeetingEndedPayload) => void;
  onParticipantJoined?: (payload: MeetingParticipantJoinedPayload) => void;
  onParticipantLeft?: (payload: MeetingParticipantLeftPayload) => void;
  onParticipantUpdated?: (payload: MeetingParticipantUpdatedPayload) => void;
  onParticipantRemoved?: (payload: MeetingParticipantRemovedPayload) => void;
  onHostTransferred?: (payload: MeetingHostTransferredPayload) => void;
  onJoinRequested?: (payload: MeetingJoinRequestUpdatedPayload) => void;
  onJoinRequestChanged?: (payload: MeetingJoinRequestUpdatedPayload) => void;
  onMessageSent?: (message: MeetingMessageResponse) => void;
  onMessageRead?: (payload: MeetingMessageReadPayload) => void;
  onChatNotificationPreferenceUpdated?: (
    payload: MeetingChatNotificationPreferenceUpdatedPayload,
  ) => void;
  onScreenShareStarted?: (payload: MeetingScreenShareStartedPayload) => void;
  onScreenShareStopped?: (payload: MeetingScreenShareStoppedPayload) => void;
  onRoomReaction?: (payload: MeetingRoomReactionPayload) => void;
}

type MeetingSocket = Socket<
  ServerToClientMeetingEvents,
  ClientToServerMeetingEvents
>;

export function useMeetingSocket({
  onHistoryVisibilityUpdated,
  meetingId,
  onStatusUpdated,
  onMeetingStarted,
  onReconnect,
  onMeetingEnded,
  onParticipantJoined,
  onParticipantLeft,
  onParticipantUpdated,
  onParticipantRemoved,
  onHostTransferred,
  onJoinRequested,
  onJoinRequestChanged,
  onMessageSent,
  onMessageRead,
  onChatNotificationPreferenceUpdated,
  onScreenShareStarted,
  onScreenShareStopped,
  onRoomReaction,
}: MeetingSocketOptions) {
  const accessToken = useAppSelector((state) => state.auth.accessToken);

  useEffect(() => {
    if (!accessToken || !meetingId) return;
    const socket = socketService.connect(
      accessToken,
    ) as unknown as MeetingSocket;
    const join = () => {
      socket.emit(MeetingSocketEvent.JOIN, { meetingId });
    };
    socket.on("connect", join);
    if (socket.connected) join();

    return () => {
      socket.off("connect", join);
      if (socket.connected) {
        socket.emit(MeetingSocketEvent.LEAVE, { meetingId });
      }
    };
  }, [accessToken, meetingId]);

  useEffect(() => {
    if (!accessToken) return;

    const socket = socketService.connect(
      accessToken,
    ) as unknown as MeetingSocket;

    const handleStatusUpdated = (payload: MeetingStatusUpdatedPayload) => {
      onStatusUpdated?.(payload);
    };
    const handleMeetingStarted = (payload: MeetingStatusUpdatedPayload) => {
      onMeetingStarted?.(payload);
      onStatusUpdated?.(payload);
    };
    const handleReconnect = () => {
      onReconnect?.();
    };
    const handleMeetingEnded = (payload: MeetingEndedPayload) => {
      onMeetingEnded?.(payload);
    };
    const handleParticipantJoined = (
      payload: MeetingParticipantJoinedPayload,
    ) => {
      onParticipantJoined?.(payload);
    };
    const handleParticipantLeft = (payload: MeetingParticipantLeftPayload) => {
      onParticipantLeft?.(payload);
    };
    const handleParticipantUpdated = (
      payload: MeetingParticipantUpdatedPayload,
    ) => {
      onParticipantUpdated?.(payload);
    };
    const handleParticipantRemoved = (
      payload: MeetingParticipantRemovedPayload,
    ) => {
      onParticipantRemoved?.(payload);
    };
    const handleHostTransferred = (payload: MeetingHostTransferredPayload) => {
      onHostTransferred?.(payload);
    };
    const handleJoinRequestChanged = (
      payload: MeetingJoinRequestUpdatedPayload,
    ) => {
      onJoinRequestChanged?.(payload);
    };
    const handleJoinRequested = (payload: MeetingJoinRequestUpdatedPayload) => {
      onJoinRequested?.(payload);
      onJoinRequestChanged?.(payload);
    };
    const handleMessageSent = (message: MeetingMessageResponse) => {
      onMessageSent?.(message);
    };
    const handleMessageRead = (payload: MeetingMessageReadPayload) => {
      onMessageRead?.(payload);
    };
    const handleChatNotificationPreferenceUpdated = (
      payload: MeetingChatNotificationPreferenceUpdatedPayload,
    ) => {
      onChatNotificationPreferenceUpdated?.(payload);
    };
    const handleScreenShareStarted = (
      payload: MeetingScreenShareStartedPayload,
    ) => {
      onScreenShareStarted?.(payload);
    };
    const handleScreenShareStopped = (
      payload: MeetingScreenShareStoppedPayload,
    ) => {
      onScreenShareStopped?.(payload);
    };
    const handleRoomReaction = (payload: MeetingRoomReactionPayload) => {
      onRoomReaction?.(payload);
    };

    const handleHistoryVisibilityUpdated = (
      payload:
        MeetingHistoryVisibilityResponse | MeetingHistoryBulkVisibilityResponse,
    ) => {
      onHistoryVisibilityUpdated?.(payload);
    };
    socket.on(
      MeetingSocketEvent.HISTORY_VISIBILITY_UPDATED,
      handleHistoryVisibilityUpdated,
    );
    socket.on(MeetingSocketEvent.PARTICIPANT_JOINED, handleParticipantJoined);
    socket.on(MeetingSocketEvent.PARTICIPANT_LEFT, handleParticipantLeft);
    socket.on(MeetingSocketEvent.PARTICIPANT_UPDATED, handleParticipantUpdated);
    socket.on(MeetingSocketEvent.PARTICIPANT_REMOVED, handleParticipantRemoved);
    socket.on(MeetingSocketEvent.HOST_TRANSFERRED, handleHostTransferred);
    socket.on(MeetingSocketEvent.STATUS_UPDATED, handleStatusUpdated);
    socket.on(MeetingSocketEvent.STARTED, handleMeetingStarted);
    socket.on("connect", handleReconnect);
    socket.on(MeetingSocketEvent.ENDED, handleMeetingEnded);
    socket.on(MeetingSocketEvent.JOIN_REQUESTED, handleJoinRequested);
    socket.on(
      MeetingSocketEvent.JOIN_REQUEST_UPDATED,
      handleJoinRequestChanged,
    );
    socket.on(MeetingSocketEvent.MESSAGE_SENT, handleMessageSent);
    socket.on(MeetingSocketEvent.MESSAGE_READ, handleMessageRead);
    socket.on(
      MeetingSocketEvent.CHAT_NOTIFICATION_PREFERENCE_UPDATED,
      handleChatNotificationPreferenceUpdated,
    );
    socket.on(
      MeetingSocketEvent.SCREEN_SHARE_STARTED,
      handleScreenShareStarted,
    );
    socket.on(
      MeetingSocketEvent.SCREEN_SHARE_STOPPED,
      handleScreenShareStopped,
    );
    socket.on(MeetingSocketEvent.ROOM_REACTION, handleRoomReaction);

    return () => {
      socket.off(
        MeetingSocketEvent.HISTORY_VISIBILITY_UPDATED,
        handleHistoryVisibilityUpdated,
      );
      socket.off(
        MeetingSocketEvent.PARTICIPANT_JOINED,
        handleParticipantJoined,
      );
      socket.off(MeetingSocketEvent.PARTICIPANT_LEFT, handleParticipantLeft);
      socket.off(
        MeetingSocketEvent.PARTICIPANT_UPDATED,
        handleParticipantUpdated,
      );
      socket.off(
        MeetingSocketEvent.PARTICIPANT_REMOVED,
        handleParticipantRemoved,
      );
      socket.off(MeetingSocketEvent.HOST_TRANSFERRED, handleHostTransferred);
      socket.off(MeetingSocketEvent.STATUS_UPDATED, handleStatusUpdated);
      socket.off(MeetingSocketEvent.STARTED, handleMeetingStarted);
      socket.off("connect", handleReconnect);
      socket.off(MeetingSocketEvent.ENDED, handleMeetingEnded);
      socket.off(MeetingSocketEvent.JOIN_REQUESTED, handleJoinRequested);
      socket.off(
        MeetingSocketEvent.JOIN_REQUEST_UPDATED,
        handleJoinRequestChanged,
      );
      socket.off(MeetingSocketEvent.MESSAGE_SENT, handleMessageSent);
      socket.off(MeetingSocketEvent.MESSAGE_READ, handleMessageRead);
      socket.off(
        MeetingSocketEvent.CHAT_NOTIFICATION_PREFERENCE_UPDATED,
        handleChatNotificationPreferenceUpdated,
      );
      socket.off(
        MeetingSocketEvent.SCREEN_SHARE_STARTED,
        handleScreenShareStarted,
      );
      socket.off(
        MeetingSocketEvent.SCREEN_SHARE_STOPPED,
        handleScreenShareStopped,
      );
      socket.off(MeetingSocketEvent.ROOM_REACTION, handleRoomReaction);
    };
  }, [
    onHistoryVisibilityUpdated,
    accessToken,
    onHostTransferred,
    onJoinRequestChanged,
    onJoinRequested,
    onMeetingEnded,
    onMessageRead,
    onMessageSent,
    onChatNotificationPreferenceUpdated,
    onScreenShareStarted,
    onScreenShareStopped,
    onRoomReaction,
    onParticipantJoined,
    onParticipantLeft,
    onParticipantRemoved,
    onParticipantUpdated,
    onStatusUpdated,
    onMeetingStarted,
    onReconnect,
  ]);
}
