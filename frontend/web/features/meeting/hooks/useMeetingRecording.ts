"use client";

import { useCallback, useEffect, useState } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { showMeetingActionError } from "../utils/meeting-action-errors";
import { recordingApi } from "../api/meeting-recording.api";
import { isMeetingRoomClosing } from "../api/meeting-room-requests";
import type {
  RecordingLayout,
  RecordingSettings,
  RecordingRoomStatus,
} from "../types/meeting-recording.types";
import { meetingKeys } from "../types/meeting.query-keys";
import { useRecordingEvents } from "./useRecordingEvents";
import { useAppSelector } from "@/store/store";
import {
  recordingPollInterval,
  recordingRequestRefreshAt,
} from "../utils/recording-polling";
import {
  recordingErrorMessage,
  recordingErrorIsPermanent,
} from "../utils/recording-errors";

export function useMeetingRecordingStatus(
  joinToken: string,
  meetingId: string,
  observeOnly = false,
  requestsPage = 1,
) {
  const userId = useAppSelector((state) => state.auth.userId);
  const client = useQueryClient();
  const refresh = useCallback(() => {
    if (isMeetingRoomClosing(joinToken)) return;
    void client.invalidateQueries({
      queryKey: ["meeting-recording-status", userId, joinToken],
    });
    void client.invalidateQueries({ queryKey: ["meeting-recordings", userId] });
  }, [client, joinToken, userId]);
  const connected = useRecordingEvents(refresh, meetingId, !observeOnly);
  const query = useQuery({
    queryKey: ["meeting-recording-status", userId, joinToken, requestsPage],
    queryFn: () => recordingApi.status(joinToken, requestsPage),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => {
      if (
        observeOnly ||
        isMeetingRoomClosing(joinToken) ||
        recordingErrorIsPermanent(query.state.error)
      )
        return false;
      if (query.state.error) return 30_000;

      return recordingPollInterval(query.state.data, connected);
    },
    staleTime: 2000,
    retry: (failureCount, error) =>
      failureCount < 2 &&
      !isMeetingRoomClosing(joinToken) &&
      !recordingErrorIsPermanent(error),
    enabled: Boolean(userId),
  });
  useEffect(() => {
    const requestRefreshAt = recordingRequestRefreshAt(query.data, Date.now());
    if (observeOnly || requestRefreshAt === undefined) return;
    const timer = window.setTimeout(
      () => {
        void client.invalidateQueries({
          queryKey: ["meeting-recording-status", userId, joinToken],
        });
      },
      Math.max(1, requestRefreshAt - Date.now() + 100),
    );

    return () => window.clearTimeout(timer);
  }, [query.data, observeOnly, client, userId, joinToken]);

  return { query, refresh };
}

function useMeetingRecordingActions(joinToken: string, refresh: () => void) {
  const userId = useAppSelector((state) => state.auth.userId);
  const client = useQueryClient();
  const handleMutationError = (error: unknown) => {
    showMeetingActionError(error, recordingErrorMessage(error));
    refresh();
  };
  const start = useMutation({
    mutationFn: ({
      layout,
      key,
      captureTrackSid,
    }: {
      layout: RecordingLayout;
      key: string;
      captureTrackSid?: string;
    }) => recordingApi.start(joinToken, layout, key, captureTrackSid),
    onSuccess: refresh,
    onError: handleMutationError,
  });
  const stop = useMutation({
    mutationFn: ({ id, key }: { id: string; key: string }) =>
      recordingApi.stop(joinToken, id, key),
    onSuccess: refresh,
    onError: handleMutationError,
  });
  const pause = useMutation({
    mutationFn: ({ id, key }: { id: string; key: string }) =>
      recordingApi.pause(joinToken, id, key),
    onSuccess: refresh,
    onError: handleMutationError,
  });
  const resume = useMutation({
    mutationFn: ({ id, key }: { id: string; key: string }) =>
      recordingApi.resume(joinToken, id, key),
    onSuccess: refresh,
    onError: handleMutationError,
  });
  const configure = useMutation({
    mutationFn: (settings: RecordingSettings) =>
      recordingApi.configure(joinToken, settings),
    onSuccess: refresh,
    onError: handleMutationError,
  });
  const requestPermission = useMutation({
    mutationFn: () => recordingApi.requestPermission(joinToken),
    onSuccess: (request) => {
      client.setQueriesData<RecordingRoomStatus>(
        { queryKey: ["meeting-recording-status", userId, joinToken] },
        (current) =>
          current
            ? {
                ...current,
                recordingRequest: request,
                canRequestRecording: false,
              }
            : current,
      );
      toast.success("Recording permission request sent to the host");
      refresh();
    },
    onError: handleMutationError,
  });
  const answerPermissionRequest = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      recordingApi.answerPermissionRequest(joinToken, id, approve),
    onSuccess: () => {
      void client.invalidateQueries({
        queryKey: meetingKeys.participantsRoot(joinToken),
      });
      refresh();
    },
    onError: handleMutationError,
  });

  return {
    start,
    stop,
    pause,
    resume,
    configure,
    requestPermission,
    answerPermissionRequest,
  };
}

export function useMeetingRecording(joinToken: string, meetingId: string) {
  const [requestsPage, setRequestsPage] = useState(1);
  const { query, refresh } = useMeetingRecordingStatus(
    joinToken,
    meetingId,
    false,
    requestsPage,
  );
  const actions = useMeetingRecordingActions(joinToken, refresh);

  return { query, requestsPage, setRequestsPage, ...actions };
}
