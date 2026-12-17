"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useMeetingRecordingStatus } from "../../hooks/useMeetingRecording";
import { formatElapsedTime } from "../../utils/meeting-room.utils";
import { recordingElapsedSeconds } from "../../utils/recording-duration";
import { recordingFailureMessage } from "../../utils/recording-errors";

export function MeetingRecordingBanner({
  joinToken,
  meetingId,
}: {
  joinToken: string;
  meetingId: string;
}) {
  const { query } = useMeetingRecordingStatus(joinToken, meetingId, true);
  const recording = query.data?.recording;
  const activeRecordersCount = query.data?.activeRecordersCount ?? 0;
  const queuePosition = query.data?.queuePosition;
  const queueExpiresAt = query.data?.queueExpiresAt;
  const isQueued =
    recording?.status === "STARTING" &&
    recording.failureCode === "WAITING_FOR_CAPACITY";
  const stopped = Boolean(recording?.stopRequestedAt && recording.stoppedAt);
  const announced = useRef<string | null>(null);
  const queuedIdRef = useRef<string | null>(null);
  const turnAnnouncedIdRef = useRef<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!recording) {
      queuedIdRef.current = null;

      return;
    }
    if (isQueued) {
      queuedIdRef.current = recording.id;
    } else if (
      queuedIdRef.current === recording.id &&
      turnAnnouncedIdRef.current !== recording.id &&
      !recording.stopRequestedAt &&
      (recording.status === "STARTING" || recording.status === "RECORDING")
    ) {
      turnAnnouncedIdRef.current = recording.id;
      toast.success(
        "Your recording slot is ready. Starting meeting recording…",
      );
    }
    const key = `${recording.id}:${recording.status}:${recording.failureCode ?? ""}:${stopped}`;
    if (announced.current === key) return;
    if (recording.status === "RECORDING")
      toast.info(
        "This meeting is being recorded, including shared screens and audio.",
        { duration: 8000 },
      );
    else if (recording.status === "PAUSED")
      toast.info("Recording is paused. Audio and video are not being saved.");
    else if (stopped)
      toast.info("Recording stopped. The video is being processed.");
    announced.current = key;
  }, [recording, isQueued, stopped]);
  useEffect(() => {
    if (recording?.status !== "RECORDING" && !isQueued) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);

    return () => window.clearInterval(timer);
  }, [recording?.status, isQueued]);
  if (!recording) return null;
  const elapsed = recordingElapsedSeconds(recording, now);
  const queueExpiresMs = queueExpiresAt ? Date.parse(queueExpiresAt) : NaN;
  const queueRemainingSeconds = Number.isFinite(queueExpiresMs)
    ? Math.max(0, Math.ceil((queueExpiresMs - now) / 1000))
    : null;
  const queueLabel = [
    queuePosition && queuePosition > 0 ? `#${queuePosition}` : null,
    queueRemainingSeconds !== null
      ? `${formatElapsedTime(queueRemainingSeconds)} left`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const processingMessage = recording.failureCode
    ? recordingFailureMessage(recording.failureCode, recording.status)
    : recording.stopRequestedAt && !stopped
      ? "Stopping recording…"
      : "Processing recording…";

  return (
    <span
      role="status"
      className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-semibold ${recording.status === "PAUSED" || isQueued ? "bg-warning-soft text-warning-content" : "bg-destructive-soft text-destructive-content"}`}
    >
      <span
        className={`h-2 w-2 rounded-full ${recording.status === "PAUSED" || isQueued ? "bg-warning-content" : "bg-destructive-content"}`}
      />
      {recording.status === "RECORDING"
        ? `REC${activeRecordersCount > 1 ? ` (${activeRecordersCount})` : ""} ${formatElapsedTime(elapsed)}`
        : recording.status === "STARTING"
          ? isQueued
            ? `Queued${queueLabel ? ` (${queueLabel})` : ""}. Keep this tab open.`
            : "Starting recording…"
          : recording.status === "PAUSING"
            ? "Pausing recording…"
            : recording.status === "PAUSED"
              ? `Paused ${formatElapsedTime(elapsed)}`
              : processingMessage}
    </span>
  );
}
