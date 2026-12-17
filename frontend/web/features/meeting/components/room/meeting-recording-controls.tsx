"use client";

import { showMeetingActionError } from "../../utils/meeting-action-errors";
import { useEffect, useRef, useState } from "react";
import { Circle, Square, Pause, Play, Hand } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useAppSelector } from "@/store/store";
import { useMeetingRecording } from "../../hooks/useMeetingRecording";
import { useMeetingTabCapture } from "../../hooks/useMeetingTabCapture";
import { MeetingRoomControlButton } from "../common/meeting-room-control-button";
import { MeetingButton } from "../ui/meeting-form-controls";
import { MeetingRecordingRequests } from "./meeting-recording-requests";
import { ClientMeetingRecordingControls } from "./client-meeting-recording-controls";
import { recordingButtonState } from "../../utils/recording-control-label";
import { recordingErrorMessage } from "../../utils/recording-errors";

export function MeetingRecordingControls({
  joinToken,
  meetingId,
}: {
  joinToken: string;
  meetingId: string;
}) {
  const {
    query,
    refresh,
    requestsPage,
    setRequestsPage,
    start,
    stop,
    pause,
    resume,
    requestPermission,
    answerPermissionRequest,
  } = useMeetingRecording(joinToken, meetingId);
  const userId = useAppSelector((state) => state.auth.userId);
  const [dialog, setDialog] = useState<"start" | "stop" | null>(null);
  const state = query.data;
  const active = Boolean(state?.recording);
  const starting = state?.recording?.status === "STARTING";
  const cancellingStartup = dialog === "stop" && starting;
  const captureFinished =
    state?.recording?.status === "PROCESSING" &&
    Boolean(state.recording.stoppedAt);
  const [capturing, setCapturing] = useState(false);
  const stoppingId = useRef<string | null>(null);
  const stopOnce = async (id: string) => {
    if (stoppingId.current === id) return;
    stoppingId.current = id;
    try {
      await stop.mutateAsync({ id, key: crypto.randomUUID() });
      setDialog(null);
    } catch {
      // The mutation hook reports the failure. Allow a manual retry.
      if (stoppingId.current === id) stoppingId.current = null;
    }
  };
  const { capture, release, isCapturing } = useMeetingTabCapture(
    joinToken,
    () => {
      if (state?.recording && !state.recording.stopRequestedAt)
        void stopOnce(state.recording.id);
    },
    state?.recording?.status === "RECORDING" ? state.recording.id : undefined,
    state?.captureSubscribers,
  );
  useEffect(() => {
    if (!active || captureFinished) void release();
  }, [active, captureFinished, release]);
  const { canControl, disabled, loading, label } = recordingButtonState(state, {
    checking: query.isPending,
    failed: query.isError,
    starting: capturing || start.isPending,
    stopping: stop.isPending,
    transitioning: pause.isPending || resume.isPending,
    requesting: requestPermission.isPending,
  });
  const processing = Boolean(
    state?.recording?.stopRequestedAt ||
    state?.recording?.status === "PROCESSING",
  );
  const checkingStatus = query.isPending;
  const statusMessage = checkingStatus
    ? "Checking recording availability…"
    : query.isError
      ? recordingErrorMessage(
          query.error,
          "Could not check recording availability.",
        )
      : undefined;
  const permissionMessage =
    state && !state.needsRecordingPermission && !canControl
      ? "You don't have permission to control this recording. Ask the meeting host to grant recording access."
      : undefined;
  const recordingPermissionReason =
    statusMessage ??
    (processing
      ? "The recording is being processed."
      : (!active && state?.unavailableReason) || permissionMessage);
  const needsPermission = state?.needsRecordingPermission;

  if (state?.recordingMode === "client") {
    return (
      <ClientMeetingRecordingControls
        joinToken={joinToken}
        state={state}
        isQueryPending={query.isPending}
        isQueryError={query.isError}
        queryError={query.error}
        requestsPage={requestsPage}
        setRequestsPage={setRequestsPage}
        requestPermission={requestPermission}
        answerPermissionRequest={answerPermissionRequest}
        onRefresh={refresh ?? (() => {})}
      />
    );
  }

  const submit = async () => {
    if (dialog === "start") {
      setCapturing(true);
      let startRequested = false;
      try {
        const captureTrackSid = await capture();
        startRequested = true;
        const result = await start.mutateAsync({
          layout: "grid",
          captureTrackSid,
          key: crypto.randomUUID(),
        });
        // The picker stream can end before the status query learns the accepted recording ID.
        if (!isCapturing()) await stopOnce(result.id);
        setDialog(null);
      } catch (error) {
        await release();
        // Mutation errors are already reported by the recording hook.
        if (!startRequested && error instanceof Error)
          showMeetingActionError(
            error,
            error.name === "NotAllowedError"
              ? "Tab recording was cancelled. Choose this Meeting tab to start."
              : error.message,
          );
      } finally {
        setCapturing(false);
      }
    } else if (state?.recording) {
      await stopOnce(state.recording.id);
    }
  };

  return (
    <>
      <span title={disabled ? recordingPermissionReason : undefined}>
        <MeetingRoomControlButton
          disabledReason={recordingPermissionReason}
          label={label}
          ariaLabel={
            active && !state?.recording?.stopRequestedAt && !needsPermission
              ? starting
                ? "Cancel recording startup"
                : "Stop recording"
              : label
          }
          icon={needsPermission ? Hand : active ? Square : Circle}
          active={active && !needsPermission}
          disabled={disabled}
          loading={loading}
          onClick={() => {
            if (needsPermission) {
              requestPermission.mutate();

              return;
            }
            setDialog(active ? "stop" : "start");
          }}
        />
      </span>
      {state && (
        <MeetingRecordingRequests
          state={state}
          saving={answerPermissionRequest.isPending}
          pendingAnswer={answerPermissionRequest.variables}
          requestsPage={requestsPage}
          onPageChange={setRequestsPage}
          onAnswer={(id, approve) =>
            answerPermissionRequest.mutate({ id, approve })
          }
        />
      )}
      {active && state?.pauseAvailable && (
        <MeetingRoomControlButton
          label={
            resume.isPending
              ? "Resuming…"
              : pause.isPending || state.recording?.status === "PAUSING"
                ? "Pausing…"
                : state.recording?.status === "PAUSED"
                  ? "Resume"
                  : "Pause"
          }
          icon={state.recording?.status === "PAUSED" ? Play : Pause}
          loading={pause.isPending || resume.isPending}
          disabled={
            stop.isPending ||
            pause.isPending ||
            resume.isPending ||
            !(state.capabilities.canPause || state.capabilities.canResume)
          }
          onClick={() => {
            if (!state.recording) return;
            const command = {
              id: state.recording.id,
              key: crypto.randomUUID(),
            };
            if (state.capabilities.canResume) resume.mutate(command);
            else pause.mutate(command);
          }}
        />
      )}
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
      >
        <DialogContent
          className="p-6"
          aria-labelledby="recording-confirm-title"
        >
          <DialogTitle id="recording-confirm-title">
            {cancellingStartup
              ? "Cancel recording startup?"
              : dialog === "stop"
                ? "Stop recording?"
                : "Record this meeting?"}
          </DialogTitle>
          <DialogDescription className="mt-3">
            {cancellingStartup
              ? state?.recording?.failureCode === "WAITING_FOR_CAPACITY"
                ? `This room is queued${state.queuePosition ? ` at position #${state.queuePosition}` : ""} (max wait 15 minutes). Leaving the queue cancels startup.`
                : "Wait for Recording to appear if you want a saved video."
              : dialog === "stop"
                ? "The recording will be processed and saved. The meeting will continue."
                : `Choose this Meeting tab in the browser picker. The full application view, including shared content and open panels, will be recorded with meeting audio. Everyone will be notified. ${state?.ownerId === userId ? "You own the recording and can share it afterwards." : "The meeting creator owns the recording and can give you access afterwards."}`}
          </DialogDescription>
          <div className="mt-6 flex justify-end gap-2">
            <MeetingButton tone="secondary" onClick={() => setDialog(null)}>
              {cancellingStartup ? "Keep waiting" : "Cancel"}
            </MeetingButton>
            <MeetingButton
              loading={capturing || start.isPending || stop.isPending}
              tone={dialog === "stop" ? "danger" : "primary"}
              onClick={submit}
              disabled={capturing || start.isPending || stop.isPending}
            >
              {cancellingStartup
                ? "Cancel startup"
                : dialog === "stop"
                  ? "Stop recording"
                  : "Start recording"}
            </MeetingButton>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
