"use client";

import { LiveKitRoom } from "@livekit/components-react";
import { useMeetingRoomJoinFlow } from "../../hooks/useMeetingRoomJoinFlow";
import { useMeetingRoomConnection } from "../../hooks/useMeetingRoomConnection";
import { MEETING_CONNECTION_LABELS } from "../../types/meeting-error.constants";
import {
  MeetingJoinFlowStep,
  MeetingPreJoinMode,
} from "../../types/meeting.types";
import {
  getAudioSetting,
  getVideoSetting,
} from "../../utils/meeting-room.utils";
import { MeetingAccessDenied } from "./meeting-access-denied";
import { MeetingPreJoin } from "./meeting-prejoin";
import { MeetingPasswordGate } from "./meeting-password-gate";
import { MeetingRoomContent } from "./meeting-room-content";
import { MeetingRoomError, MeetingRoomLoading } from "./meeting-room-state";
import { MeetingWaitingApproval } from "./meeting-waiting-approval";
import { MeetingWaitingHost } from "./meeting-waiting-host";

interface MeetingRoomShellProps {
  joinToken: string;
}

export function MeetingRoomShell({ joinToken }: MeetingRoomShellProps) {
  const {
    flowStep,
    room,
    access,
    isStartingScheduledMeeting,
    waitingStatus,
    settings,
    preJoinProps,
    passwordGateProps,
    goBackToMeetings,
  } = useMeetingRoomJoinFlow(joinToken);
  const connection = useMeetingRoomConnection({
    joinToken,
    onExit: goBackToMeetings,
  });

  switch (flowStep) {
    case MeetingJoinFlowStep.CHECKING:
    case MeetingJoinFlowStep.JOINING:
      return <MeetingRoomLoading joinToken={joinToken} />;
    case MeetingJoinFlowStep.PREJOIN:
      return (
        <MeetingPreJoin mode={MeetingPreJoinMode.JOIN} {...preJoinProps} />
      );
    case MeetingJoinFlowStep.PASSWORD:
      return <MeetingPasswordGate {...passwordGateProps} />;
    case MeetingJoinFlowStep.WAITING_HOST:
      return access ? (
        <MeetingWaitingHost
          access={access}
          isStarting={isStartingScheduledMeeting}
          onBack={goBackToMeetings}
          onStart={preJoinProps.onStart}
        />
      ) : (
        <MeetingRoomError onBack={goBackToMeetings} />
      );
    case MeetingJoinFlowStep.WAITING_APPROVAL:
      return (
        <MeetingWaitingApproval
          status={waitingStatus}
          onBack={goBackToMeetings}
        />
      );
    case MeetingJoinFlowStep.ACCESS_DENIED:
      return <MeetingAccessDenied onBack={goBackToMeetings} />;
    case MeetingJoinFlowStep.ERROR:
      return <MeetingRoomError onBack={goBackToMeetings} />;
    case MeetingJoinFlowStep.ROOM:
      if (!room) return <MeetingRoomError onBack={goBackToMeetings} />;
      if (connection.hasConnectionFailed)
        return (
          <MeetingRoomError
            onBack={goBackToMeetings}
            title={MEETING_CONNECTION_LABELS.failedTitle}
            description={MEETING_CONNECTION_LABELS.failedDescription}
            onRetry={connection.retry}
            retryLabel={MEETING_CONNECTION_LABELS.retry}
          />
        );
      return (
        <LiveKitRoom
          key={connection.attempt}
          serverUrl={room.livekit.serverUrl}
          token={room.livekit.token}
          connect
          audio={getAudioSetting(settings)}
          video={getVideoSetting(settings)}
          onConnected={connection.handleConnected}
          onDisconnected={connection.handleDisconnected}
          onError={connection.handleError}
          onMediaDeviceFailure={() => undefined}
          className="contents"
        >
          <MeetingRoomContent
            meetingId={room.meeting.id}
            joinToken={room.meeting.joinToken}
            participantRole={room.meeting.participantRole}
            initialAutoAdmit={room.meeting.autoAdmit}
            initialChatEnabled={room.meeting.chatEnabled}
            initialScreenShareEnabled={room.meeting.screenShareEnabled}
            initialActiveScreenShareUserId={
              room.meeting.activeScreenShareUserId
            }
            initialScreenShareStartedAt={room.meeting.screenShareStartedAt}
            initialChatMuted={room.meeting.chatMuted}
            initialHandRaisedAt={room.meeting.handRaisedAt}
            settings={settings}
          />
        </LiveKitRoom>
      );
  }
}
