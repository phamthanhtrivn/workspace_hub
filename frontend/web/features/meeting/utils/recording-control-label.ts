import type { RecordingRoomStatus } from "../types/meeting-recording.types";

export function recordingButtonState(
  state: RecordingRoomStatus | undefined,
  pending: {
    checking: boolean;
    failed: boolean;
    starting: boolean;
    stopping: boolean;
    transitioning: boolean;
    requesting: boolean;
  },
) {
  const canControl = state?.recording
    ? state.capabilities.canStop
    : state?.capabilities.canStart;
  const loading =
    pending.checking ||
    pending.starting ||
    pending.stopping ||
    pending.requesting;
  const disabled =
    loading ||
    pending.failed ||
    pending.transitioning ||
    (state?.needsRecordingPermission
      ? !state.canRequestRecording || !state.recordingAvailable
      : !canControl);

  function label() {
    if (pending.checking) return "Checking…";
    if (state?.needsRecordingPermission)
      return state.recordingRequest?.status === "PENDING"
        ? "Request pending"
        : "Ask to record";
    if (pending.stopping) return "Stopping…";
    if (pending.starting) return "Starting…";

    return recordingControlLabel(state?.recording, state?.queuePosition);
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
