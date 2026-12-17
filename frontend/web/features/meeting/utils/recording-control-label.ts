import type { RecordingRoomStatus } from "../types/meeting-recording.types";

export function recordingButtonState(
  state: RecordingRoomStatus | undefined,
  pending: {
    checking: boolean;
    failed: boolean;
    starting: boolean;
    stopping: boolean;
    finalizing?: boolean;
    transitioning: boolean;
    requesting: boolean;
  },
) {
  const isClientMode = state?.recordingMode === "client";
  const effectiveRecording = isClientMode
    ? (state.myRecording ?? null)
    : state?.recording;
  const effectiveAvailable = isClientMode
    ? Boolean(state.clientRecordingAvailable ?? true)
    : Boolean(state?.recordingAvailable);
  const canControl = isClientMode
    ? effectiveRecording
      ? Boolean(state.capabilities.canStopClient ?? state.capabilities.canStop)
      : Boolean(
          state.capabilities.canStartClient ?? state.capabilities.canStart,
        )
    : state?.recording
      ? state.capabilities.canStop
      : state?.capabilities.canStart;
  const loading =
    pending.checking ||
    pending.starting ||
    pending.stopping ||
    Boolean(pending.finalizing) ||
    pending.requesting;
  const disabled =
    loading ||
    pending.failed ||
    pending.transitioning ||
    (state?.needsRecordingPermission
      ? !state.canRequestRecording || !effectiveAvailable
      : !canControl);

  function label() {
    if (pending.checking) return "Checking…";
    if (state?.needsRecordingPermission)
      return state.recordingRequest?.status === "PENDING"
        ? "Request pending"
        : "Ask to record";
    if (pending.finalizing) return "Uploading recording…";
    if (pending.stopping) return "Stopping…";
    if (pending.starting) return "Starting…";

    return recordingControlLabel(effectiveRecording, state?.queuePosition);
  }

  return { canControl, disabled, loading, label: label() };
}

export function recordingControlLabel(
  recording: RecordingRoomStatus["recording"] | undefined,
  queuePosition?: number | null,
) {
  if (!recording) return "Record";
  if (recording.stopRequestedAt)
    return recording.stoppedAt || recording.failureCode
      ? "Processing…"
      : "Stopping…";
  if (recording.failureCode === "WAITING_FOR_CAPACITY")
    return queuePosition && queuePosition > 0
      ? `Queued (#${queuePosition})`
      : "Queued";
  const labels = {
    STARTING: "Starting…",
    RECORDING: "Recording",
    PAUSING: "Pausing…",
    PAUSED: "Paused",
    PROCESSING: "Processing…",
    COMPLETED: "Completed",
    FAILED: "Failed",
    DELETED: "Record",
  } as const;

  return labels[recording.status];
}
