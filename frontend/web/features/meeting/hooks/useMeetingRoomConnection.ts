"use client";

import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import type { DisconnectReason } from "livekit-client";
import {
  MEETING_CONNECTION_LABELS,
  meetingExitToastId,
} from "../types/meeting-error.constants";
import {
  MeetingDisconnectOutcome,
  resolveMeetingDisconnect,
} from "../utils/meeting-room-connection.utils";

/**
 * Tracks the LiveKit connection so a server that cannot be reached shows an error
 * with a retry, instead of silently sending the user back to the meetings list.
 */
export function useMeetingRoomConnection(options: {
  joinToken: string;
  onExit: () => void;
}) {
  const { joinToken, onExit } = options;
  const hasConnectedRef = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [hasConnectionFailed, setHasConnectionFailed] = useState(false);

  const handleConnected = useCallback(() => {
    hasConnectedRef.current = true;
  }, []);

  const handleError = useCallback((error: Error) => {
    console.error("[meeting] LiveKit connection error", error);
  }, []);

  const handleDisconnected = useCallback(
    (reason?: DisconnectReason) => {
      const outcome = resolveMeetingDisconnect({
        hasConnected: hasConnectedRef.current,
        reason,
      });
      if (outcome !== MeetingDisconnectOutcome.EXIT)
        console.warn("[meeting] LiveKit disconnected", { reason, outcome });

      if (outcome === MeetingDisconnectOutcome.CONNECTION_FAILED) {
        setHasConnectionFailed(true);

        return;
      }
      if (outcome === MeetingDisconnectOutcome.REPLACED)
        toast.info(MEETING_CONNECTION_LABELS.replaced, {
          id: meetingExitToastId(joinToken),
        });
      if (outcome === MeetingDisconnectOutcome.LOST)
        toast.error(MEETING_CONNECTION_LABELS.lost, {
          id: meetingExitToastId(joinToken),
        });
      onExit();
    },
    [joinToken, onExit],
  );

  const retry = useCallback(() => {
    hasConnectedRef.current = false;
    setHasConnectionFailed(false);
    setAttempt((current) => current + 1);
  }, []);

  return {
    attempt,
    hasConnectionFailed,
    handleConnected,
    handleError,
    handleDisconnected,
    retry,
  };
}
