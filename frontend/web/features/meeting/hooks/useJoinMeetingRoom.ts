"use client";

import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { joinMeeting } from "../api/meeting.api";
import { meetingKeys } from "../types/meeting.query-keys";
import type {
  InstantMeetingResponse,
  MeetingJoinResponse,
  MeetingStatus,
  MeetingPreJoinSettings,
} from "../types/meeting.types";
import { saveMeetingDeviceSettings } from "../utils/meeting-device-storage";
import { useSingleFlight } from "@/lib/hooks/use-single-flight";

interface UseJoinMeetingRoomOptions {
  onMeetingUnavailable?: (status: MeetingStatus) => void;
  onJoinError?: () => void;
}

interface JoinMeetingRoomInput {
  settings: MeetingPreJoinSettings;
  password?: string;
}

export function useJoinMeetingRoom(
  joinToken: string,
  options: UseJoinMeetingRoomOptions = {},
) {
  const queryClient = useQueryClient();
  const queryKey = meetingKeys.room(joinToken);
  const isInstantMeetingResponse = (
    response: MeetingJoinResponse,
  ): response is InstantMeetingResponse =>
    "meeting" in response && "livekit" in response;

  const {
    data,
    isError,
    isPending,
    mutateAsync,
  } = useMutation({
    mutationFn: ({ settings, password }: JoinMeetingRoomInput) =>
      joinMeeting(joinToken, {
        deviceSettings: {
          cameraEnabled: settings.cameraEnabled,
          microphoneEnabled: settings.microphoneEnabled,
          cameraDeviceId: settings.cameraDeviceId || undefined,
          microphoneDeviceId: settings.microphoneDeviceId || undefined,
        },
        password: password?.trim() || undefined,
      }),
    onSuccess: (response) => {
      if (isInstantMeetingResponse(response.data)) {
        queryClient.setQueryData(queryKey, response);
        return;
      }

      if (response.data.status === "ENDED" || response.data.status === "CANCELLED") {
        options.onMeetingUnavailable?.(response.data.status);
      }
    },
    onError: () => {
      options.onJoinError?.();
    },
  });

  const joinLock = useSingleFlight();
  const joinRoom = useCallback(
    (settings: MeetingPreJoinSettings, password?: string) => {
      // A second join issues a second LiveKit token for the same identity, and LiveKit
      // then disconnects the first session. Click + approval events can race here.
      if (!joinToken || joinLock.isRunning()) return;
      if (queryClient.getQueryData(meetingKeys.room(joinToken))) return;

      saveMeetingDeviceSettings(settings);
      void joinLock
        .run(() => mutateAsync({ settings, password }))
        .catch(() => undefined); // surfaced through the mutation's onError
    },
    [joinLock, joinToken, mutateAsync, queryClient],
  );

  return {
    joinRoom,
    isJoining: isPending,
    isJoinError: isError,
    room:
      data?.data && isInstantMeetingResponse(data.data) ? data.data : undefined,
  };
}
