"use client";

import { MeetingUserAvatar } from "../common/meeting-user-avatar";
import {
  VideoTrack,
  isTrackReference,
  type TrackReferenceOrPlaceholder,
} from "@livekit/components-react";
import { Hand, MonitorUp, Pin } from "lucide-react";
import { useMeetingParticipantTile } from "@/features/meeting/hooks/useMeetingParticipantTile";
import { cn } from "@/lib/utils";

import { MeetingIconDropdown } from "../common/meeting-icon-dropdown";

interface MeetingParticipantTileProps {
  trackRef: TrackReferenceOrPlaceholder;
  isMainTile: boolean;
  isScreenShare?: boolean;
  compact?: boolean;
  isAudioMutedForMe?: boolean;
  isPinnedForMe?: boolean;
  handRaisedAt?: string | null;
  isPreferencePending?: boolean;
  onToggleAudioMute?: (participantId: string) => void;
  onTogglePin?: (participantId: string) => void;
}

export function MeetingParticipantTile({
  trackRef,
  isMainTile,
  isScreenShare = false,
  compact = false,
  isAudioMutedForMe = false,
  isPinnedForMe = false,
  handRaisedAt = null,
  isPreferencePending = false,
  onToggleAudioMute,
  onTogglePin,
}: MeetingParticipantTileProps) {
  const {
    actionItems,
    actionMenuLabel,
    AudioStatusIcon,
    audioStatusIconClassName,
    avatarUrl,
    displayName,
    hasVideo,
    participantAudioLabel,
    pinnedLabel,
    roleLabel,
    shouldShowSpeakingHighlight,
  } = useMeetingParticipantTile({
    trackRef,
    isAudioMutedForMe,
    isPinnedForMe,
    isPreferencePending,
    onToggleAudioMute,
    onTogglePin,
  });

  return (
    <article
      data-meeting-participant-id={trackRef.participant.identity}
      className={cn(
        "relative flex min-h-0 min-w-0 h-full overflow-hidden rounded-panel border border-border bg-media-background text-media-foreground transition-colors duration-200",
        shouldShowSpeakingHighlight
          ? "border-success-outline/70 ring-2 ring-success-outline/45"
          : "",
        isMainTile && !isScreenShare ? "lg:col-span-2 lg:row-span-2" : "",
        isScreenShare ? "bg-overlay" : "",
      )}
    >
      {isPinnedForMe || handRaisedAt ? (
        <div
          className={cn(
            "absolute z-10 flex flex-col gap-1",
            compact ? "left-1.5 top-1.5" : "left-3 top-3",
          )}
        >
          {isPinnedForMe ? (
            <span
              className={cn(
                "grid place-items-center rounded-md bg-primary/90 text-primary-foreground ring-1 ring-ring/35 shadow-panel",
                compact ? "h-6 w-6" : "h-8 w-8",
              )}
              aria-label={pinnedLabel}
              title={pinnedLabel}
            >
              <Pin className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
            </span>
          ) : null}

          {handRaisedAt ? (
            <span
              className={cn(
                "grid place-items-center rounded-md bg-warning/95 text-warning-foreground ring-1 ring-warning-outline/70 shadow-panel",
                compact ? "h-6 w-6" : "h-8 w-8",
              )}
              aria-label="Hand raised"
              title="Hand raised"
            >
              <Hand className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
            </span>
          ) : null}
        </div>
      ) : null}

      {actionItems.length > 0 ? (
        <div
          className={cn(
            "absolute z-10 rounded-md bg-media-surface text-media-foreground [&>div>button:focus-visible]:outline-media-foreground",
            compact
              ? "right-1.5 top-1.5 [&_button]:h-6 [&_button]:w-6"
              : "right-3 top-3",
          )}
        >
          <MeetingIconDropdown label={actionMenuLabel} items={actionItems} />
        </div>
      ) : null}

      {hasVideo && isTrackReference(trackRef) ? (
        <VideoTrack
          trackRef={trackRef}
          className={cn(
            "h-full w-full",
            isScreenShare ? "bg-overlay object-contain" : "object-cover",
          )}
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-[radial-gradient(circle_at_top,var(--media-background),transparent_38%),var(--media-background)] text-center">
          <MeetingUserAvatar
            userId={trackRef.participant.identity}
            src={avatarUrl}
            alt={displayName}
            className={cn(
              "rounded-full ring-2 ring-border/14",
              compact ? "h-10 w-10" : "h-24 w-24",
            )}
          />
        </div>
      )}

      <div
        className={cn(
          "absolute flex items-center justify-between",
          compact
            ? "bottom-1.5 left-1.5 right-1.5 gap-1.5"
            : "bottom-3 left-3 right-3 gap-2",
        )}
      >
        <div
          className={cn(
            "min-w-0 bg-overlay/90 text-media-foreground backdrop-blur",
            compact ? "rounded px-2 py-1" : "rounded-md px-3 py-2",
          )}
        >
          <p
            className={cn(
              "truncate font-semibold",
              compact ? "text-xs leading-tight" : "text-sm",
            )}
          >
            {displayName}
          </p>
          {roleLabel ? (
            <p
              className={cn(
                "font-semibold text-media-foreground",
                compact ? "text-[10px] leading-tight" : "text-xs",
              )}
            >
              {roleLabel}
            </p>
          ) : null}
          {isScreenShare ? (
            <p className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-media-foreground">
              <MonitorUp className="h-3.5 w-3.5" />
              Sharing screen
            </p>
          ) : null}
        </div>
        <span
          className={cn(
            "grid shrink-0 place-items-center bg-overlay/90 text-media-foreground backdrop-blur",
            compact
              ? "h-7 w-7 rounded [&>svg]:h-3.5 [&>svg]:w-3.5"
              : "h-9 w-9 rounded-md",
          )}
          aria-label={participantAudioLabel}
          title={participantAudioLabel}
        >
          <AudioStatusIcon className={audioStatusIconClassName} />
        </span>
      </div>
    </article>
  );
}
