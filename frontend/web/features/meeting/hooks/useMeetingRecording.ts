"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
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

const roomRequestPages = new Map<string, number>();
const pageListeners = new Set<() => void>();

function setRoomRequestsPage(joinToken: string, page: number) {
  const normalized = Math.max(1, Math.trunc(page));
  const current = roomRequestPages.get(joinToken) ?? 1;
  if (current === normalized) return;
  if (normalized === 1) roomRequestPages.delete(joinToken);
  else roomRequestPages.set(joinToken, normalized);
  pageListeners.forEach((listener) => listener());
}

function subscribeRoomRequestsPage(listener: () => void) {
  pageListeners.add(listener);

  return () => {
    pageListeners.delete(listener);
  };
}

function useSharedRequestsPage(joinToken: string) {
  const requestsPage = useSyncExternalStore(
    subscribeRoomRequestsPage,
    () => roomRequestPages.get(joinToken) ?? 1,
    () => 1,
  );
  const setRequestsPage = useCallback(
    (page: number) => setRoomRequestsPage(joinToken, page),
    [joinToken],
  );

  return { requestsPage, setRequestsPage };
}

export function useMeetingRecordingStatus(
  joinToken: string,
  meetingId: string,
  observeOnly = false,
) {
  const userId = useAppSelector((state) => state.auth.userId);
  const client = useQueryClient();
  const { requestsPage } = useSharedRequestsPage(joinToken);
  const refresh = useCallback(() => {
    if (isMeetingRoomClosing(joinToken)) return;
    void client.invalidateQueries({
      queryKey: ["meeting-recording-status", userId, joinToken],
    });
    void client.invalidateQueries({ queryKey: ["meeting-recordings", userId] });
  }, [client, joinToken, userId]);
  const shouldRefreshOnMemberExit = useCallback(() => {
    const cached = client.getQueryData<RecordingRoomStatus>([
      "meeting-recording-status",
      userId,
      joinToken,
      requestsPage,
    ]);
    if (!cached) return true;

    return Boolean(cached.capabilities.canGrantRecord || cached.recording);
  }, [client, userId, joinToken, requestsPage]);
  const connected = useRecordingEvents(
    refresh,
    meetingId,
    !observeOnly,
    shouldRefreshOnMemberExit,
  );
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
  const { requestsPage, setRequestsPage } = useSharedRequestsPage(joinToken);
  useEffect(() => {
    return () => {
      setRoomRequestsPage(joinToken, 1);
    };
  }, [joinToken]);
  const { query, refresh } = useMeetingRecordingStatus(joinToken, meetingId);
  const actions = useMeetingRecordingActions(joinToken, refresh);

  return { query, refresh, requestsPage, setRequestsPage, ...actions };
}
