"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRoomContext } from "@livekit/components-react";
import {
  RoomEvent,
  Track,
  type LocalTrackPublication,
  type RemoteTrack,
  type RemoteTrackPublication,
  type TrackPublication,
} from "livekit-client";
import { toast } from "sonner";
import { recordingApi, uploadPartToS3 } from "../api/meeting-recording.api";
import type { ClientRecordingCompletedPart } from "../types/meeting-recording.types";
import { showMeetingActionError } from "../utils/meeting-action-errors";
import { recordingErrorMessage } from "../utils/recording-errors";

const PREFERRED_MIME_TYPES = [
  "video/mp4;codecs=avc1,mp4a.40.2",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
] as const;

const TIMESLICE_MS = 5000;
const DEFAULT_PART_SIZE_BYTES = 6 * 1024 * 1024;
const PART_UPLOAD_MAX_ATTEMPTS = 3;

type CaptureTrack = MediaStreamTrack & {
  getCaptureHandle?: () => { handle: string; origin?: string } | null;
};

type CaptureDevices = MediaDevices & {
  setCaptureHandleConfig?: (config: {
    handle: string;
    exposeOrigin?: boolean;
    permittedOrigins?: string[];
  }) => void;
};

export type ClientRecordingPhase =
  "idle" | "starting" | "recording" | "paused" | "finalizing";

export interface ClientRecordingProgress {
  phase: ClientRecordingPhase;
  recordingId: string | null;
  uploadingParts: number;
  uploadedBytes: number;
  pendingParts: number;
}

const INITIAL_PROGRESS: ClientRecordingProgress = {
  phase: "idle",
  recordingId: null,
  uploadingParts: 0,
  uploadedBytes: 0,
  pendingParts: 0,
};

function selectSupportedMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "video/webm";
  for (const candidate of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }

  return "video/webm";
}

function waitMs(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

export function useClientMeetingRecording(
  joinToken: string,
  onRefresh: () => void,
) {
  const room = useRoomContext();
  const [progress, setProgress] =
    useState<ClientRecordingProgress>(INITIAL_PROGRESS);

  const handleRef = useRef("");
  const phaseRef = useRef<ClientRecordingPhase>("idle");
  const recordingIdRef = useRef<string | null>(null);
  const partSizeRef = useRef(DEFAULT_PART_SIZE_BYTES);
  const mimeTypeRef = useRef("video/webm");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioDestinationRef = useRef<MediaStreamAudioDestinationNode | null>(
    null,
  );
  const keepaliveNodesRef = useRef<{
    oscillator: OscillatorNode;
    gain: GainNode;
  } | null>(null);
  const audioSourcesRef = useRef(
    new Map<
      string,
      { track: MediaStreamTrack; source: MediaStreamAudioSourceNode }
    >(),
  );
  const roomCleanupRef = useRef<(() => void) | null>(null);

  const pendingChunksRef = useRef<Blob[]>([]);
  const pendingBytesRef = useRef(0);
  const nextPartNumberRef = useRef(1);
  const uploadedPartsRef = useRef<ClientRecordingCompletedPart[]>([]);
  const uploadedBytesRef = useRef(0);
  const totalRecordedBytesRef = useRef(0);
  const uploadQueueRef = useRef<Promise<void>>(Promise.resolve());
  const uploadErrorRef = useRef<unknown>(null);

  const accumulatedMsRef = useRef(0);
  const segmentStartMsRef = useRef<number | null>(null);
  const stopPromiseRef = useRef<Promise<void> | null>(null);

  const setPhase = useCallback((next: ClientRecordingPhase) => {
    phaseRef.current = next;
    setProgress((current) => ({ ...current, phase: next }));
  }, []);

  const detachAudioTrack = useCallback((key: string) => {
    const existing = audioSourcesRef.current.get(key);
    if (!existing) return;
    try {
      existing.source.disconnect();
    } catch {
      // Ignore already-disconnected audio nodes.
    }
    audioSourcesRef.current.delete(key);
  }, []);

  const attachAudioTrack = useCallback(
    (key: string, mediaTrack?: MediaStreamTrack | null) => {
      const ctx = audioContextRef.current;
      const dest = audioDestinationRef.current;
      if (!ctx || !dest || !mediaTrack || mediaTrack.readyState !== "live") {
        return;
      }
      const existing = audioSourcesRef.current.get(key);
      if (existing?.track === mediaTrack) return;
      if (existing) detachAudioTrack(key);

      const source = ctx.createMediaStreamSource(new MediaStream([mediaTrack]));
      source.connect(dest);
      audioSourcesRef.current.set(key, { track: mediaTrack, source });
    },
    [detachAudioTrack],
  );

  const cleanupMedia = useCallback(async () => {
    roomCleanupRef.current?.();
    roomCleanupRef.current = null;

    for (const key of Array.from(audioSourcesRef.current.keys())) {
      detachAudioTrack(key);
    }

    if (keepaliveNodesRef.current) {
      try {
        keepaliveNodesRef.current.oscillator.stop();
        keepaliveNodesRef.current.oscillator.disconnect();
        keepaliveNodesRef.current.gain.disconnect();
      } catch {
        // Ignore oscillator teardown errors.
      }
      keepaliveNodesRef.current = null;
    }

    if (audioContextRef.current) {
      await audioContextRef.current.close().catch(() => undefined);
      audioContextRef.current = null;
      audioDestinationRef.current = null;
    }

    if (displayStreamRef.current) {
      for (const track of displayStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors.
        }
      }
      displayStreamRef.current = null;
    }

    mediaRecorderRef.current = null;
  }, [detachAudioTrack]);

  const resetSessionState = useCallback(() => {
    recordingIdRef.current = null;
    pendingChunksRef.current = [];
    pendingBytesRef.current = 0;
    nextPartNumberRef.current = 1;
    uploadedPartsRef.current = [];
    uploadedBytesRef.current = 0;
    totalRecordedBytesRef.current = 0;
    uploadQueueRef.current = Promise.resolve();
    uploadErrorRef.current = null;
    accumulatedMsRef.current = 0;
    segmentStartMsRef.current = null;
    stopPromiseRef.current = null;
    phaseRef.current = "idle";
    setProgress(INITIAL_PROGRESS);
  }, []);

  const uploadSinglePart = useCallback(
    async (recordingId: string, partNumber: number, blob: Blob) => {
      let lastError: unknown;
      for (let attempt = 1; attempt <= PART_UPLOAD_MAX_ATTEMPTS; attempt++) {
        try {
          const { url } = await recordingApi.getPartUploadUrl(
            joinToken,
            recordingId,
            partNumber,
          );
          const etag = await uploadPartToS3(url, blob);
          uploadedPartsRef.current.push({ partNumber, etag });
          uploadedBytesRef.current += blob.size;
          setProgress((current) => ({
            ...current,
            uploadingParts: Math.max(0, current.uploadingParts - 1),
            uploadedBytes: uploadedBytesRef.current,
          }));

          return;
        } catch (error) {
          lastError = error;
          if (attempt < PART_UPLOAD_MAX_ATTEMPTS) {
            await waitMs(500 * 2 ** (attempt - 1));
          }
        }
      }
      setProgress((current) => ({
        ...current,
        uploadingParts: Math.max(0, current.uploadingParts - 1),
      }));
      throw lastError;
    },
    [joinToken],
  );

  const enqueuePartUpload = useCallback(
    (recordingId: string, blob: Blob) => {
      if (!blob.size) return;
      const partNumber = nextPartNumberRef.current++;
      setProgress((current) => ({
        ...current,
        uploadingParts: current.uploadingParts + 1,
        pendingParts: current.pendingParts + 1,
      }));
      const nextTask = uploadQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          await uploadSinglePart(recordingId, partNumber, blob);
          setProgress((current) => ({
            ...current,
            pendingParts: Math.max(0, current.pendingParts - 1),
          }));
        })
        .catch((error: unknown) => {
          uploadErrorRef.current = error;
          setProgress((current) => ({
            ...current,
            pendingParts: Math.max(0, current.pendingParts - 1),
          }));
          throw error;
        });
      uploadQueueRef.current = nextTask;
    },
    [uploadSinglePart],
  );

  const drainPendingChunks = useCallback(
    (recordingId: string, flushAll: boolean) => {
      const partSize = partSizeRef.current;
      while (pendingBytesRef.current >= partSize) {
        const combined = new Blob(pendingChunksRef.current);
        const partBlob = combined.slice(0, partSize);
        const remainder = combined.slice(partSize);
        pendingChunksRef.current = remainder.size > 0 ? [remainder] : [];
        pendingBytesRef.current = remainder.size;
        enqueuePartUpload(recordingId, partBlob);
      }
      if (flushAll && pendingBytesRef.current > 0) {
        const finalBlob = new Blob(pendingChunksRef.current);
        pendingChunksRef.current = [];
        pendingBytesRef.current = 0;
        enqueuePartUpload(recordingId, finalBlob);
      }
    },
    [enqueuePartUpload],
  );

  const stop = useCallback(async () => {
    if (stopPromiseRef.current) return stopPromiseRef.current;
    const recordingId = recordingIdRef.current;
    const recorder = mediaRecorderRef.current;
    if (!recordingId || phaseRef.current === "idle") return;

    const promise = (async () => {
      setPhase("finalizing");
      if (segmentStartMsRef.current !== null) {
        accumulatedMsRef.current += Date.now() - segmentStartMsRef.current;
        segmentStartMsRef.current = null;
      }

      if (recorder && recorder.state !== "inactive") {
        await new Promise<void>((resolve) => {
          const prevOnStop = recorder.onstop;
          recorder.onstop = (ev) => {
            prevOnStop?.call(recorder, ev);
            resolve();
          };
          try {
            recorder.stop();
          } catch {
            resolve();
          }
        });
      }

      await cleanupMedia();
      drainPendingChunks(recordingId, true);

      try {
        await uploadQueueRef.current;
        if (uploadErrorRef.current) throw uploadErrorRef.current;

        if (uploadedPartsRef.current.length === 0) {
          await recordingApi
            .abortClientUpload(joinToken, recordingId, "EMPTY_RECORDING")
            .catch(() => undefined);
          toast.info("Recording stopped before any media was captured.");
        } else {
          const durationSeconds = Math.max(
            1,
            Math.round(accumulatedMsRef.current / 1000),
          );
          await recordingApi.completeClientUpload(joinToken, recordingId, {
            parts: uploadedPartsRef.current,
            durationSeconds,
            sizeBytes: totalRecordedBytesRef.current,
            mimeType: mimeTypeRef.current,
          });
          toast.success("Recording saved.");
        }
      } catch (error) {
        await recordingApi
          .abortClientUpload(joinToken, recordingId, "UPLOAD_ABORTED")
          .catch(() => undefined);
        showMeetingActionError(
          error,
          recordingErrorMessage(
            error,
            "Failed to upload recording. Please try again.",
          ),
        );
      } finally {
        resetSessionState();
        onRefresh();
      }
    })();

    stopPromiseRef.current = promise;

    return promise;
  }, [
    cleanupMedia,
    drainPendingChunks,
    joinToken,
    onRefresh,
    resetSessionState,
    setPhase,
  ]);

  const abort = useCallback(
    async (reason = "UPLOAD_ABORTED") => {
      const recordingId = recordingIdRef.current;
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors during abort.
        }
      }
      await cleanupMedia();
      if (recordingId) {
        await recordingApi
          .abortClientUpload(joinToken, recordingId, reason)
          .catch(() => undefined);
      }
      resetSessionState();
      onRefresh();
    },
    [cleanupMedia, joinToken, onRefresh, resetSessionState],
  );

  const pause = useCallback(async () => {
    const recorder = mediaRecorderRef.current;
    const recordingId = recordingIdRef.current;
    if (!recorder || !recordingId || phaseRef.current !== "recording") return;
    if (recorder.state === "recording") recorder.pause();
    if (segmentStartMsRef.current !== null) {
      accumulatedMsRef.current += Date.now() - segmentStartMsRef.current;
      segmentStartMsRef.current = null;
    }
    setPhase("paused");
    try {
      await recordingApi.pause(joinToken, recordingId, crypto.randomUUID());
      onRefresh();
    } catch (error) {
      showMeetingActionError(
        error,
        recordingErrorMessage(error, "Could not sync paused recording state."),
      );
    }
  }, [joinToken, onRefresh, setPhase]);

  const resume = useCallback(async () => {
    const recorder = mediaRecorderRef.current;
    const recordingId = recordingIdRef.current;
    if (!recorder || !recordingId || phaseRef.current !== "paused") return;
    if (recorder.state === "paused") recorder.resume();
    segmentStartMsRef.current = Date.now();
    setPhase("recording");
    try {
      await recordingApi.resume(joinToken, recordingId, crypto.randomUUID());
      onRefresh();
    } catch (error) {
      showMeetingActionError(
        error,
        recordingErrorMessage(error, "Could not sync resumed recording state."),
      );
    }
  }, [joinToken, onRefresh, setPhase]);

  const start = useCallback(async () => {
    if (phaseRef.current !== "idle") return;
    const devices = navigator.mediaDevices as CaptureDevices | undefined;
    if (!devices?.setCaptureHandleConfig || !devices?.getDisplayMedia) {
      throw new Error("Record this meeting tab using desktop Chrome or Edge.");
    }

    setPhase("starting");
    let stream: MediaStream | null = null;
    let initSessionId: string | null = null;

    try {
      const handle = crypto.randomUUID();
      handleRef.current = handle;
      devices.setCaptureHandleConfig({
        handle,
        exposeOrigin: true,
        permittedOrigins: [window.location.origin],
      });

      stream = await devices.getDisplayMedia({
        video: {
          displaySurface: "browser",
          width: { max: 1280 },
          height: { max: 720 },
          frameRate: { max: 30 },
        },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: "include",
        surfaceSwitching: "exclude",
        monitorTypeSurfaces: "exclude",
      } as DisplayMediaStreamOptions);

      const videoTrack = stream.getVideoTracks()[0] as CaptureTrack | undefined;
      const captureHandle = videoTrack?.getCaptureHandle?.();
      if (
        !videoTrack ||
        videoTrack.getSettings().displaySurface !== "browser" ||
        captureHandle?.handle !== handleRef.current ||
        captureHandle.origin !== window.location.origin
      ) {
        throw new Error("Choose this Meeting tab to record the application.");
      }

      displayStreamRef.current = stream;

      const audioCtx = new AudioContext();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume();
      }
      const dest = audioCtx.createMediaStreamDestination();
      const oscillator = audioCtx.createOscillator();
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      oscillator.connect(silentGain);
      silentGain.connect(dest);
      oscillator.start();

      audioContextRef.current = audioCtx;
      audioDestinationRef.current = dest;
      keepaliveNodesRef.current = { oscillator, gain: silentGain };

      for (const participant of room.remoteParticipants.values()) {
        for (const pub of participant.audioTrackPublications.values()) {
          if (
            (pub.source === Track.Source.Microphone ||
              pub.source === Track.Source.ScreenShareAudio) &&
            pub.isSubscribed &&
            pub.track?.mediaStreamTrack
          ) {
            attachAudioTrack(
              `${participant.identity}:${pub.trackSid}`,
              pub.track.mediaStreamTrack,
            );
          }
        }
      }

      for (const pub of room.localParticipant.audioTrackPublications.values()) {
        if (pub.track?.mediaStreamTrack) {
          attachAudioTrack(`local:${pub.trackSid}`, pub.track.mediaStreamTrack);
        }
      }

      const handleTrackSubscribed = (
        track: RemoteTrack,
        publication: RemoteTrackPublication,
        participant: { identity: string },
      ) => {
        if (track.kind !== Track.Kind.Audio) return;
        attachAudioTrack(
          `${participant.identity}:${publication.trackSid}`,
          track.mediaStreamTrack,
        );
      };
      const handleTrackUnsubscribed = (
        track: RemoteTrack,
        publication: RemoteTrackPublication,
        participant: { identity: string },
      ) => {
        if (track.kind !== Track.Kind.Audio) return;
        detachAudioTrack(`${participant.identity}:${publication.trackSid}`);
      };
      const handleTrackUnmuted = (
        publication: TrackPublication,
        participant: { identity?: string; isLocal?: boolean },
      ) => {
        if (publication.kind !== Track.Kind.Audio) return;
        const prefix = participant.isLocal
          ? "local"
          : (participant.identity ?? "remote");
        attachAudioTrack(
          `${prefix}:${publication.trackSid}`,
          publication.track?.mediaStreamTrack,
        );
      };
      const handleLocalTrackPublished = (pub: LocalTrackPublication) => {
        if (pub.kind !== Track.Kind.Audio) return;
        attachAudioTrack(`local:${pub.trackSid}`, pub.track?.mediaStreamTrack);
      };
      const handleLocalTrackUnpublished = (pub: LocalTrackPublication) => {
        if (pub.kind !== Track.Kind.Audio) return;
        detachAudioTrack(`local:${pub.trackSid}`);
      };

      room.on(RoomEvent.TrackSubscribed, handleTrackSubscribed);
      room.on(RoomEvent.TrackUnsubscribed, handleTrackUnsubscribed);
      room.on(RoomEvent.TrackUnmuted, handleTrackUnmuted);
      room.on(RoomEvent.LocalTrackPublished, handleLocalTrackPublished);
      room.on(RoomEvent.LocalTrackUnpublished, handleLocalTrackUnpublished);
      roomCleanupRef.current = () => {
        room.off(RoomEvent.TrackSubscribed, handleTrackSubscribed);
        room.off(RoomEvent.TrackUnsubscribed, handleTrackUnsubscribed);
        room.off(RoomEvent.TrackUnmuted, handleTrackUnmuted);
        room.off(RoomEvent.LocalTrackPublished, handleLocalTrackPublished);
        room.off(RoomEvent.LocalTrackUnpublished, handleLocalTrackUnpublished);
      };

      const selectedMimeType = selectSupportedMimeType();
      const session = await recordingApi.initClientUpload(
        joinToken,
        selectedMimeType,
      );
      initSessionId = session.recordingId;
      recordingIdRef.current = session.recordingId;
      partSizeRef.current = session.partSizeBytes || DEFAULT_PART_SIZE_BYTES;
      mimeTypeRef.current = selectedMimeType;

      const combinedStream = new MediaStream([
        videoTrack,
        ...dest.stream.getAudioTracks(),
      ]);
      const recorder = new MediaRecorder(combinedStream, {
        mimeType: selectedMimeType,
      });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (!event.data || event.data.size === 0) return;
        pendingChunksRef.current.push(event.data);
        pendingBytesRef.current += event.data.size;
        totalRecordedBytesRef.current += event.data.size;
        if (recordingIdRef.current) {
          drainPendingChunks(recordingIdRef.current, false);
        }
      };

      const handleCaptureEnded = () => {
        if (phaseRef.current === "recording" || phaseRef.current === "paused") {
          void stop();
        }
      };
      videoTrack.addEventListener("ended", handleCaptureEnded, { once: true });
      videoTrack.addEventListener("capturehandlechange", () => {
        const current = videoTrack.getCaptureHandle?.();
        if (
          current?.handle !== handleRef.current ||
          current.origin !== window.location.origin
        ) {
          handleCaptureEnded();
        }
      });

      accumulatedMsRef.current = 0;
      segmentStartMsRef.current = Date.now();
      recorder.start(TIMESLICE_MS);

      phaseRef.current = "recording";
      setProgress({
        phase: "recording",
        recordingId: session.recordingId,
        uploadingParts: 0,
        uploadedBytes: 0,
        pendingParts: 0,
      });
      onRefresh();
    } catch (error) {
      if (stream) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // Ignore cleanup errors.
          }
        }
      }
      await cleanupMedia();
      if (initSessionId) {
        await recordingApi
          .abortClientUpload(joinToken, initSessionId, "START_CANCELLED")
          .catch(() => undefined);
      }
      resetSessionState();
      throw error;
    }
  }, [
    attachAudioTrack,
    cleanupMedia,
    detachAudioTrack,
    drainPendingChunks,
    joinToken,
    onRefresh,
    resetSessionState,
    room,
    setPhase,
    stop,
  ]);

  useEffect(() => {
    if (progress.phase === "idle") return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [progress.phase]);

  useEffect(() => {
    const devices = navigator.mediaDevices as CaptureDevices | undefined;

    return () => {
      if (phaseRef.current === "recording" || phaseRef.current === "paused") {
        void stop();
      } else {
        void cleanupMedia();
      }
      devices?.setCaptureHandleConfig?.({ handle: "", permittedOrigins: [] });
    };
  }, [cleanupMedia, stop]);

  return {
    progress,
    isActive: progress.phase === "recording" || progress.phase === "paused",
    isStarting: progress.phase === "starting",
    isFinalizing: progress.phase === "finalizing",
    start,
    stop,
    pause,
    resume,
    abort,
  };
}
