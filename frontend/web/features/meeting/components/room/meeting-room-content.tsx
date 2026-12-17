"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useConnectionState } from "@livekit/components-react";
import { ChevronLeft, ChevronRight, Video } from "lucide-react";
import { MeetingAlertDialog } from "@/features/meeting/components/common/meeting-alert-dialog";
import { useMeetingChatNotificationPreference } from "@/features/meeting/hooks/useMeetingChatNotificationPreference";
import { useMeetingParticipantGrid } from "@/features/meeting/hooks/useMeetingParticipantGrid";
import { useMeetingParticipantViewPreferences } from "@/features/meeting/hooks/useMeetingParticipantViewPreferences";
import { useMeetingHandStates } from "@/features/meeting/hooks/useMeetingHandStates";
import { useMeetingRoomInteractions } from "@/features/meeting/hooks/useMeetingRoomInteractions";
import { useMeetingRoomLifecycle } from "@/features/meeting/hooks/useMeetingRoomLifecycle";
import { useMeetingScreenShare } from "@/features/meeting/hooks/useMeetingScreenShare";
import { useMeetingSocket } from "@/features/meeting/hooks/useMeetingSocket";
import { useAppSelector } from "@/store/store";
import type {
  MeetingParticipantResponse,
  MeetingParticipantRole,
  MeetingPreJoinSettings,
  MeetingRoomReactionResponse,
} from "../../types/meeting.types";
import { MEETING_ROOM_REACTION_ANIMATION_MS } from "../../types/meeting.constants";
import { MeetingRoomPanel } from "../../types/meeting.types";
import {
  formatElapsedTime,
  getRoomStatusLabel,
} from "../../utils/meeting-room.utils";
import { MeetingRoomAudioRenderer } from "./meeting-room-audio-renderer";
import { MeetingRoomFooter } from "./meeting-room-footer";
import { MeetingRecordingBanner } from "./meeting-recording-banner";
import { MeetingRoomReactionOverlay } from "./meeting-room-reaction-overlay";
import { MeetingRoomStage } from "./meeting-room-stage";
import { MeetingRoomSidePanel } from "./side-panel/meeting-room-side-panel";
import { Button } from "@/components/ui/button";

function MeetingClock() {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((performance.now() - start) / 1000));
    }, 1000);

    return () => window.clearInterval(timer);
  }, []);

  return (
    <span className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-muted-foreground ring-1 ring-border/10">
      {formatElapsedTime(elapsedSeconds)}
    </span>
  );
}

interface MeetingRoomContentProps {
  meetingId: string;
  joinToken: string;
  participantRole: MeetingParticipantRole;
  initialAutoAdmit: boolean;
  initialChatEnabled: boolean;
  initialScreenShareEnabled: boolean;
  initialActiveScreenShareUserId: string | null;
  initialScreenShareStartedAt: string | null;
  initialChatMuted: boolean;
  initialHandRaisedAt: string | null;
  settings: MeetingPreJoinSettings;
}

export function MeetingRoomContent({
  meetingId,
  joinToken,
  participantRole,
  initialAutoAdmit,
  initialChatEnabled,
  initialScreenShareEnabled,
  initialActiveScreenShareUserId,
  initialScreenShareStartedAt,
  initialChatMuted,
  initialHandRaisedAt,
  settings,
}: MeetingRoomContentProps) {
  const connectionState = useConnectionState();
  const currentUserId = useAppSelector((state) => state.auth.userId);
  const stageContainerRef = useRef<HTMLElement | null>(null);
  const reactionTimeoutIdsRef = useRef(new Map<string, number>());
  const [activePanel, setActivePanel] = useState(MeetingRoomPanel.NONE);
  const [roomReactions, setRoomReactions] = useState<
    MeetingRoomReactionResponse[]
  >([]);
  const {
    mutedParticipantIds,
    pinnedParticipantId,
    isParticipantViewPreferencePending,
    toggleParticipantAudioMute,
    toggleParticipantPin,
  } = useMeetingParticipantViewPreferences(joinToken);
  const {
    currentUserHandRaisedAt,
    getParticipantHandRaisedAt,
    applyParticipantHandState,
  } = useMeetingHandStates({
    joinToken,
    currentUserId,
    initialCurrentUserHandRaisedAt: initialHandRaisedAt,
  });
  const {
    canGoNext,
    canGoPrevious,
    currentParticipantPage,
    goToNextParticipantPage,
    goToPreviousParticipantPage,
    participantCount,
    participantGridClassName,
    participantTileFrameClassName,
    activeScreenShareTrack,
    showParticipantPagination,
    totalParticipantPages,
    visibleCameraTracks,
  } = useMeetingParticipantGrid(activePanel, pinnedParticipantId);

  const {
    autoAdmit,
    setAutoAdmit,
    chatEnabled,
    setChatEnabled,
    currentParticipantRole,
    handleLeave,
    handleEndForEveryone,
    alertDialogProps,
    isLeavePending,
    isEndPending,
  } = useMeetingRoomLifecycle({
    meetingId,
    joinToken,
    participantRole,
    initialAutoAdmit,
    initialChatEnabled,
  });
  const { chatMuted, isChatNotificationPreferencePending, setChatMuted } =
    useMeetingChatNotificationPreference({
      meetingId,
      joinToken,
      initialChatMuted,
    });
  const {
    screenShareEnabled,
    setScreenShareEnabled,
    activeScreenShareUserId,
    isLocalSharing,
    isScreenSharePending,
    canStartScreenShare,
    toggleScreenShare,
    alertDialogProps: screenShareAlertDialogProps,
  } = useMeetingScreenShare({
    meetingId,
    joinToken,
    participantRole: currentParticipantRole,
    initialScreenShareEnabled,
    initialActiveScreenShareUserId,
    initialScreenShareStartedAt,
    activeScreenShareTrack,
  });
  const addRoomReaction = useCallback(
    (reaction: MeetingRoomReactionResponse) => {
      if (reaction.meetingId !== meetingId) return;

      if (reactionTimeoutIdsRef.current.has(reaction.id)) return;
      setRoomReactions((current) => [...current, reaction]);

      const timeoutId = window.setTimeout(() => {
        reactionTimeoutIdsRef.current.delete(reaction.id);
        setRoomReactions((current) =>
          current.filter((item) => item.id !== reaction.id),
        );
      }, MEETING_ROOM_REACTION_ANIMATION_MS);
      reactionTimeoutIdsRef.current.set(reaction.id, timeoutId);
    },
    [meetingId],
  );
  const handleParticipantUpdated = useCallback(
    (participant: MeetingParticipantResponse) => {
      if (participant.meetingId !== meetingId) return;

      applyParticipantHandState(participant);
    },
    [applyParticipantHandState, meetingId],
  );
  const { isHandUpdatePending, isReactionPending, toggleHand, sendReaction } =
    useMeetingRoomInteractions({
      joinToken,
      onHandUpdated: handleParticipantUpdated,
      onRoomReactionSent: addRoomReaction,
    });

  useMeetingSocket({
    onParticipantUpdated: handleParticipantUpdated,
    onRoomReaction: addRoomReaction,
  });

  useEffect(
    () => () => {
      reactionTimeoutIdsRef.current.forEach((timeoutId) => {
        window.clearTimeout(timeoutId);
      });
      reactionTimeoutIdsRef.current.clear();
    },
    [],
  );

  const closePanel = () => setActivePanel(MeetingRoomPanel.NONE);
  const isScreenSharing = Boolean(activeScreenShareTrack);

  return (
    <div className="@container/meeting-room fixed inset-0 z-[90] flex h-dvh min-h-0 min-w-0 flex-col overflow-hidden bg-card text-foreground">
      <header className="flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-2 py-2 border-b border-border bg-card px-4 sm:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-secondary text-secondary-foreground">
            <Video className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold sm:text-base">
              Instant meeting
            </h1>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden rounded-md bg-success-soft px-3 py-1.5 text-xs font-semibold text-success-content ring-1 ring-success-outline/15 sm:inline-flex">
            {getRoomStatusLabel(connectionState)}
          </span>
          <MeetingRecordingBanner joinToken={joinToken} meetingId={meetingId} />
          <MeetingClock />
        </div>
      </header>

      <main className="relative flex min-h-0 min-w-0 flex-1">
        <section
          ref={stageContainerRef}
          className={cn(
            "@container/meeting-stage relative min-h-0 min-w-0 flex-1",
            isScreenSharing
              ? "overflow-hidden px-3 py-2 sm:px-4 sm:py-3"
              : "overflow-y-auto px-4 py-4 sm:px-6",
          )}
        >
          <MeetingRoomReactionOverlay
            containerRef={stageContainerRef}
            reactions={roomReactions}
          />
          <div
            className={cn(
              "flex flex-col",
              isScreenSharing
                ? "h-full min-h-0"
                : "min-h-full justify-start lg:justify-center",
            )}
          >
            <MeetingRoomStage
              activeScreenShareTrack={activeScreenShareTrack}
              visibleCameraTracks={visibleCameraTracks}
              participantGridClassName={participantGridClassName}
              participantTileFrameClassName={participantTileFrameClassName}
              mutedParticipantIds={mutedParticipantIds}
              pinnedParticipantId={pinnedParticipantId}
              getParticipantHandRaisedAt={getParticipantHandRaisedAt}
              isParticipantViewPreferencePending={
                isParticipantViewPreferencePending
              }
              onToggleParticipantAudioMute={toggleParticipantAudioMute}
              onToggleParticipantPin={toggleParticipantPin}
            />
            {showParticipantPagination ? (
              <div
                className={cn("shrink-0", isScreenSharing ? "mt-2" : "mt-6")}
              >
                <div className="mx-auto flex w-fit items-center justify-center gap-2 rounded-md bg-muted px-2 py-1.5 text-xs font-semibold text-muted-foreground ring-1 ring-border/8">
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={!canGoPrevious}
                    onClick={goToPreviousParticipantPage}
                    className="cursor-pointer inline-flex h-8 w-8 items-center justify-center rounded-control transition disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-muted-foreground sm:w-auto sm:gap-1.5 sm:px-2.5"
                    aria-label="Previous"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span className="hidden sm:inline">Previous</span>
                  </Button>

                  <span className="min-w-14 rounded-md bg-accent px-2.5 py-1.5 text-center text-muted-foreground ring-1 ring-border/6">
                    {currentParticipantPage} / {totalParticipantPages}
                  </span>

                  <Button
                    variant="ghost"
                    type="button"
                    disabled={!canGoNext}
                    onClick={goToNextParticipantPage}
                    className="cursor-pointer inline-flex h-8 w-8 items-center justify-center rounded-control transition disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-muted-foreground sm:w-auto sm:gap-1.5 sm:px-2.5"
                    aria-label="Next"
                  >
                    <span className="hidden sm:inline">Next</span>
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </section>

        <MeetingRoomSidePanel
          activePanel={activePanel}
          joinToken={joinToken}
          meetingId={meetingId}
          participantRole={currentParticipantRole}
          participantCount={participantCount}
          autoAdmit={autoAdmit}
          onAutoAdmitChange={setAutoAdmit}
          chatEnabled={chatEnabled}
          onChatEnabledChange={setChatEnabled}
          screenShareEnabled={screenShareEnabled}
          onScreenShareEnabledChange={setScreenShareEnabled}
          activeScreenShareUserId={activeScreenShareUserId}
          chatMuted={chatMuted}
          isChatNotificationPreferencePending={
            isChatNotificationPreferencePending
          }
          onChatMutedChange={setChatMuted}
          mutedParticipantIds={mutedParticipantIds}
          pinnedParticipantId={pinnedParticipantId}
          isParticipantViewPreferencePending={
            isParticipantViewPreferencePending
          }
          onToggleParticipantAudioMute={toggleParticipantAudioMute}
          onToggleParticipantPin={toggleParticipantPin}
          onClose={closePanel}
        />
      </main>

      <MeetingRoomFooter
        activePanel={activePanel}
        joinToken={joinToken}
        meetingId={meetingId}
        participantRole={currentParticipantRole}
        settings={settings}
        chatMuted={chatMuted}
        isLocalScreenSharing={isLocalSharing}
        isScreenSharePending={isScreenSharePending}
        isHandRaised={Boolean(currentUserHandRaisedAt)}
        isHandUpdatePending={isHandUpdatePending}
        isReactionPending={isReactionPending}
        canStartScreenShare={canStartScreenShare}
        onToggleScreenShare={toggleScreenShare}
        onToggleHand={toggleHand}
        onSendReaction={sendReaction}
        onPanelChange={setActivePanel}
        onLeave={handleLeave}
        onEndForEveryone={handleEndForEveryone}
        isLeavePending={isLeavePending}
        isEndPending={isEndPending}
      />

      <MeetingRoomAudioRenderer mutedParticipantIds={mutedParticipantIds} />
      <MeetingAlertDialog {...alertDialogProps} />
      <MeetingAlertDialog {...screenShareAlertDialogProps} />
    </div>
  );
}
