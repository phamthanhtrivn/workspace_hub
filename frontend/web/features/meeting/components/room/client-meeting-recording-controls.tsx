"use client";

import { useState } from "react";
import { Circle, Hand, Pause, Play, Square } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { recordingApi } from "../../api/meeting-recording.api";
import { useClientMeetingRecording } from "../../hooks/useClientMeetingRecording";
import type { RecordingRoomStatus } from "../../types/meeting-recording.types";
import { showMeetingActionError } from "../../utils/meeting-action-errors";
import { recordingButtonState } from "../../utils/recording-control-label";
import { recordingErrorMessage } from "../../utils/recording-errors";
import { MeetingRoomControlButton } from "../common/meeting-room-control-button";
import { MeetingButton } from "../ui/meeting-form-controls";
import { MeetingRecordingRequests } from "./meeting-recording-requests";

interface ClientMeetingRecordingControlsProps {
  joinToken: string;
  state: RecordingRoomStatus | undefined;
  isQueryPending: boolean;
  isQueryError: boolean;
  queryError: unknown;
  requestsPage: number;
  setRequestsPage: (page: number) => void;
  requestPermission: {
    isPending: boolean;
    mutate: () => void;
  };
  answerPermissionRequest: {
    isPending: boolean;
    variables?: { id: string; approve: boolean };
    mutate: (args: { id: string; approve: boolean }) => void;
  };
  onRefresh: () => void;
}

export function ClientMeetingRecordingControls({
  joinToken,
  state,
  isQueryPending,
  isQueryError,
  queryError,
  requestsPage,
  setRequestsPage,
  requestPermission,
  answerPermissionRequest,
  onRefresh,
}: ClientMeetingRecordingControlsProps) {
  const [dialog, setDialog] = useState<"start" | "stop" | null>(null);
  const [isAbortingOrphan, setIsAbortingOrphan] = useState(false);
  const clientRecording = useClientMeetingRecording(joinToken, onRefresh);

  const myRecording = state?.myRecording ?? null;
  const activeLocal = clientRecording.isActive;
  const active = activeLocal || Boolean(myRecording);
  const isPaused =
    clientRecording.progress.phase === "paused" ||
    (!activeLocal && myRecording?.status === "PAUSED");

  const { canControl, disabled, loading, label } = recordingButtonState(state, {
    checking: isQueryPending,
    failed: isQueryError,
    starting: clientRecording.isStarting,
    stopping: isAbortingOrphan,
    finalizing: clientRecording.isFinalizing,
    transitioning: false,
    requesting: requestPermission.isPending,
  });

  const statusMessage = isQueryPending
    ? "Checking recording availability…"
    : isQueryError
      ? recordingErrorMessage(
          queryError,
          "Could not check recording availability.",
        )
      : undefined;
  const permissionMessage =
    state && !state.needsRecordingPermission && !canControl
      ? "You don't have permission to record this meeting. Ask the meeting host to grant recording access."
      : undefined;
  const disabledReason =
    statusMessage ??
    (clientRecording.isFinalizing
      ? "Uploading recording…"
      : (!active && !state?.clientRecordingAvailable
          ? "Recording storage is unavailable."
          : undefined) || permissionMessage);
  const needsPermission = state?.needsRecordingPermission;

  const submit = async () => {
    if (dialog === "start") {
      try {
        await clientRecording.start();
        setDialog(null);
      } catch (error) {
        if (error instanceof Error) {
          showMeetingActionError(
            error,
            error.name === "NotAllowedError"
              ? "Tab recording was cancelled. Choose this Meeting tab to start."
              : error.message,
          );
        }
      }
    } else if (dialog === "stop") {
      setDialog(null);
      if (activeLocal) {
        await clientRecording.stop();
      } else if (myRecording) {
        setIsAbortingOrphan(true);
        try {
          await recordingApi.abortClientUpload(
            joinToken,
            myRecording.id,
            "UPLOAD_ABORTED",
          );
          onRefresh();
        } catch (error) {
          showMeetingActionError(
            error,
            recordingErrorMessage(error, "Could not stop recording."),
          );
        } finally {
          setIsAbortingOrphan(false);
        }
      }
    }
  };

  return (
    <>
      <span title={disabled ? disabledReason : undefined}>
        <MeetingRoomControlButton
          disabledReason={disabledReason}
          label={
            clientRecording.isFinalizing
              ? "Uploading recording…"
              : activeLocal && isPaused
                ? "Paused"
                : activeLocal
                  ? "Recording"
                  : label
          }
          ariaLabel={active && !needsPermission ? "Stop recording" : label}
          icon={needsPermission ? Hand : active ? Square : Circle}
          active={active && !needsPermission}
          disabled={disabled && !activeLocal}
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

      {activeLocal && (
        <MeetingRoomControlButton
          label={isPaused ? "Resume" : "Pause"}
          icon={isPaused ? Play : Pause}
          disabled={clientRecording.isFinalizing}
          onClick={() => {
            if (isPaused) void clientRecording.resume();
            else void clientRecording.pause();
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
            {dialog === "stop" ? "Stop recording?" : "Record this meeting?"}
          </DialogTitle>
          <DialogDescription className="mt-3">
            {dialog === "stop"
              ? "The recording will finish uploading and be saved to your recordings library. The meeting will continue."
              : "Choose this Meeting tab in the browser picker. The full application view and meeting audio will be recorded locally and uploaded directly. Everyone will be notified. You own your recording and can share it afterwards."}
          </DialogDescription>
          <div className="mt-6 flex justify-end gap-2">
            <MeetingButton tone="secondary" onClick={() => setDialog(null)}>
              Cancel
            </MeetingButton>
            <MeetingButton
              loading={
                clientRecording.isStarting ||
                clientRecording.isFinalizing ||
                isAbortingOrphan
              }
              tone={dialog === "stop" ? "danger" : "primary"}
              onClick={submit}
              disabled={
                clientRecording.isStarting ||
                clientRecording.isFinalizing ||
                isAbortingOrphan
              }
            >
              {dialog === "stop" ? "Stop recording" : "Start recording"}
            </MeetingButton>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
