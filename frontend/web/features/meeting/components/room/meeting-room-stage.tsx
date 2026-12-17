"use client";

import type { TrackReferenceOrPlaceholder } from "@livekit/components-react";
import { MeetingParticipantTile } from "./meeting-participant-tile";

interface MeetingRoomStageProps {
  activeScreenShareTrack: TrackReferenceOrPlaceholder | null;
  visibleCameraTracks: TrackReferenceOrPlaceholder[];
  participantGridClassName: string;
  participantTileFrameClassName: string;
  mutedParticipantIds: Set<string>;
  pinnedParticipantId: string | null;
  getParticipantHandRaisedAt: (participantId: string) => string | null;
  isParticipantViewPreferencePending: (participantId: string) => boolean;
  onToggleParticipantAudioMute: (participantId: string) => void;
  onToggleParticipantPin: (participantId: string) => void;
}

export function MeetingRoomStage({
  activeScreenShareTrack,
  visibleCameraTracks,
  participantGridClassName,
  participantTileFrameClassName,
  mutedParticipantIds,
  pinnedParticipantId,
  getParticipantHandRaisedAt,
  isParticipantViewPreferencePending,
  onToggleParticipantAudioMute,
  onToggleParticipantPin,
}: MeetingRoomStageProps) {
  if (activeScreenShareTrack) {
    return (
      <div className="flex flex-1 h-full min-h-0 flex-col gap-2 @min-[860px]/meeting-stage:flex-row @min-[860px]/meeting-stage:gap-3">
        <div className="flex-1 min-h-0 min-w-0 overflow-hidden rounded-lg bg-overlay ring-1 ring-border/10">
          <MeetingParticipantTile
            trackRef={activeScreenShareTrack}
            isMainTile={false}
            isScreenShare
            isAudioMutedForMe={mutedParticipantIds.has(
              activeScreenShareTrack.participant.identity,
            )}
            isPinnedForMe={
              pinnedParticipantId ===
              activeScreenShareTrack.participant.identity
            }
            handRaisedAt={getParticipantHandRaisedAt(
              activeScreenShareTrack.participant.identity,
            )}
            isPreferencePending={isParticipantViewPreferencePending(
              activeScreenShareTrack.participant.identity,
            )}
            onToggleAudioMute={onToggleParticipantAudioMute}
            onTogglePin={onToggleParticipantPin}
          />
        </div>
        <div className="flex h-24 shrink-0 gap-2 overflow-x-auto sm:h-28 @min-[860px]/meeting-stage:h-auto @min-[860px]/meeting-stage:min-h-0 @min-[860px]/meeting-stage:w-44 @min-[860px]/meeting-stage:flex-col @min-[860px]/meeting-stage:overflow-x-visible @min-[860px]/meeting-stage:overflow-y-auto @min-[1200px]/meeting-stage:w-52">
          {visibleCameraTracks.map((trackRef) => (
            <div
              key={`${trackRef.participant.identity}-${trackRef.source}`}
              className="aspect-video h-full shrink-0 @min-[860px]/meeting-stage:h-auto @min-[860px]/meeting-stage:w-full [&>article]:!min-h-0 [&>article]:h-full"
            >
              <MeetingParticipantTile
                trackRef={trackRef}
                isMainTile={false}
                compact
                isAudioMutedForMe={mutedParticipantIds.has(
                  trackRef.participant.identity,
                )}
                isPinnedForMe={
                  pinnedParticipantId === trackRef.participant.identity
                }
                handRaisedAt={getParticipantHandRaisedAt(
                  trackRef.participant.identity,
                )}
                isPreferencePending={isParticipantViewPreferencePending(
                  trackRef.participant.identity,
                )}
                onToggleAudioMute={onToggleParticipantAudioMute}
                onTogglePin={onToggleParticipantPin}
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className={participantGridClassName}>
      {visibleCameraTracks.map((trackRef) => (
        <div
          key={`${trackRef.participant.identity}-${trackRef.source}`}
          className={participantTileFrameClassName}
        >
          <MeetingParticipantTile
            trackRef={trackRef}
            isMainTile={false}
            isAudioMutedForMe={mutedParticipantIds.has(
              trackRef.participant.identity,
            )}
            isPinnedForMe={
              pinnedParticipantId === trackRef.participant.identity
            }
            handRaisedAt={getParticipantHandRaisedAt(
              trackRef.participant.identity,
            )}
            isPreferencePending={isParticipantViewPreferencePending(
              trackRef.participant.identity,
            )}
            onToggleAudioMute={onToggleParticipantAudioMute}
            onTogglePin={onToggleParticipantPin}
          />
        </div>
      ))}
    </div>
  );
}
