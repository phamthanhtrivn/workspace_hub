"use client";

import { useCallback, useEffect, useRef } from "react";
import { useRoomContext } from "@livekit/components-react";
import { LocalVideoTrack, RoomEvent, Track } from "livekit-client";
import type { RecordingRoomStatus } from "../types/meeting-recording.types";
import { toast } from "sonner";
import { recordingApi } from "../api/meeting-recording.api";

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

export function useMeetingTabCapture(
  joinToken: string,
  onEnded: () => void,
  recordingId?: string,
  subscribers?: RecordingRoomStatus["captureSubscribers"],
) {
  const room = useRoomContext();
  const trackRef = useRef<LocalVideoTrack | null>(null);
  const publishing = useRef<Promise<unknown> | null>(null);
  const handleRef = useRef("");
  const endedRef = useRef(onEnded);
  const hidden = useRef(subscribers);
  const restrictCapture = useCallback(() => {
    if (!trackRef.current) return;
    const local = room.localParticipant;
    const publicTracks = Array.from(local.trackPublications.values())
      .filter(
        (pub) =>
          pub.trackName !== "meeting-tab-recording" &&
          pub.track !== trackRef.current,
      )
      .map((pub) => pub.trackSid);
    const recipients = new Map<string, boolean>();
    for (const participant of room.remoteParticipants.values())
      recipients.set(participant.identity, false);
    for (const participant of hidden.current ?? [])
      recipients.set(participant.identity, participant.recorder);
    local.setTrackSubscriptionPermissions(
      false,
      Array.from(recipients, ([participantIdentity, allowAll]) => ({
        participantIdentity,
        allowAll,
        allowedTrackSids: allowAll ? [] : publicTracks,
      })),
    );
  }, [room]);

  useEffect(() => {
    // A failed lookup is not a revocation. A successful empty list is.
    if (subscribers === null) return;
    hidden.current = subscribers;
    restrictCapture();
  }, [subscribers, restrictCapture]);

  useEffect(() => {
    const events = [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.Reconnected,
    ] as const;
    for (const event of events) room.on(event, restrictCapture);

    return () => {
      for (const event of events) room.off(event, restrictCapture);
    };
  }, [room, restrictCapture]);
  useEffect(() => {
    endedRef.current = onEnded;
  }, [onEnded]);

  useEffect(() => {
    if (!recordingId || !trackRef.current) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (room.activeSpeakers.length || room.localParticipant.isSpeaking) {
        window.clearInterval(timer);

        return;
      }
      if (Date.now() - started >= 15000) {
        window.clearInterval(timer);
        toast.info(
          "No speech detected yet. If you are speaking, check your microphone in Settings.",
        );
      }
    }, 500);

    return () => window.clearInterval(timer);
  }, [recordingId, room]);

  const release = useCallback(async () => {
    const track = trackRef.current;
    trackRef.current = null;
    if (!track) return;
    hidden.current = [];
    track.stop();
    const local = room.localParticipant;
    await publishing.current?.catch(() => undefined);
    await local.unpublishTrack(track).catch(() => undefined);
    if (
      !trackRef.current &&
      !Array.from(local.trackPublications.values()).some(
        (pub) => pub.trackName === "meeting-tab-recording",
      )
    )
      local.setTrackSubscriptionPermissions(true);
    await recordingApi
      .capturePermission(joinToken, false)
      .catch(() => undefined);
  }, [joinToken, room]);

  useEffect(() => {
    const devices = navigator.mediaDevices as CaptureDevices | undefined;
    handleRef.current = crypto.randomUUID();
    devices?.setCaptureHandleConfig?.({
      handle: handleRef.current,
      exposeOrigin: true,
      permittedOrigins: [window.location.origin],
    });

    return () => {
      if (trackRef.current) endedRef.current();
      void release();
      devices?.setCaptureHandleConfig?.({ handle: "", permittedOrigins: [] });
    };
  }, [release]);

  const capture = useCallback(async () => {
    const devices = navigator.mediaDevices as CaptureDevices | undefined;
    if (!devices?.setCaptureHandleConfig)
      throw new Error("Record this meeting tab using desktop Chrome or Edge.");
    const stream = await devices.getDisplayMedia({
      // Match the Egress 720p30 output on high-resolution displays.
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
    const mediaTrack = stream.getVideoTracks()[0] as CaptureTrack | undefined;
    const handle = mediaTrack?.getCaptureHandle?.();
    if (
      !mediaTrack ||
      mediaTrack.getSettings().displaySurface !== "browser" ||
      handle?.handle !== handleRef.current ||
      handle.origin !== window.location.origin
    ) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error("Choose this Meeting tab to record the application.");
    }
    const track = new LocalVideoTrack(mediaTrack);
    track.source = Track.Source.Unknown;
    trackRef.current = track;
    const endCapture = () => {
      if (trackRef.current !== track) return;
      endedRef.current();
      void release();
    };
    mediaTrack.addEventListener("ended", endCapture, { once: true });
    mediaTrack.addEventListener("capturehandlechange", () => {
      const current = mediaTrack.getCaptureHandle?.();
      if (
        trackRef.current === track &&
        (current?.handle !== handleRef.current ||
          current.origin !== window.location.origin)
      ) {
        endCapture();
      }
    });
    try {
      await recordingApi.capturePermission(joinToken, true);
      if (trackRef.current !== track) throw new Error("Tab capture ended.");
      // Apply the allowlist before publishing, including during queue waits.
      restrictCapture();
      const pending = room.localParticipant.publishTrack(track, {
        name: "meeting-tab-recording",
        source: Track.Source.Unknown,
        simulcast: false,
      });

      publishing.current = pending;
      const publication = await pending;
      if (trackRef.current !== track) throw new Error("Tab capture ended.");

      return publication.trackSid;
    } catch (error) {
      await release();
      throw error;
    } finally {
      publishing.current = null;
    }
  }, [joinToken, release, restrictCapture, room]);

  const isCapturing = useCallback(
    () => trackRef.current?.mediaStreamTrack.readyState === "live",
    [],
  );

  return { capture, release, isCapturing };
}
