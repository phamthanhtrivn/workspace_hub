const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const {
  createSourceLoader,
  repositoryRoot,
} = require("../../../../tests/support/typescript.cjs");

const projectRoot = path.join(repositoryRoot, "frontend/web");
const load = createSourceLoader(projectRoot);

test("recordingApi client upload helpers call multipart endpoints and read ETag from S3 PUT", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ kind: "fetch", url, method: init?.method, body: init?.body });
    return new Response(null, {
      status: 200,
      headers: { ETag: '"etag-part-1"' },
    });
  };
  try {
    const { recordingApi, uploadPartToS3 } = load(
      "features/meeting/api/meeting-recording.api.ts",
      {
        "./meeting-http": {
          meetingHttp: {
            post: async (url, body) => {
              calls.push({ kind: "post", url, body });
              return { data: { data: { ok: true, url: "https://s3.test/part1" } } };
            },
            get: async () => ({ data: { data: {} } }),
            patch: async () => ({ data: { data: {} } }),
            put: async () => ({ data: { data: {} } }),
            delete: async () => ({ data: { data: {} } }),
          },
        },
        "@/features/chat/api/chat.api": {
          normalizeApiResponse: (payload) => payload,
        },
      },
    );

    assert.equal(typeof recordingApi.initClientUpload, "function");
    assert.equal(typeof recordingApi.getPartUploadUrl, "function");
    assert.equal(typeof recordingApi.completeClientUpload, "function");
    assert.equal(typeof recordingApi.abortClientUpload, "function");

    await recordingApi.initClientUpload("tok-1", "video/webm;codecs=vp9,opus");
    await recordingApi.getPartUploadUrl("tok-1", "rec-1", 1);
    const etag = await uploadPartToS3("https://s3.test/part1", new Blob(["hello"]));
    assert.equal(etag, '"etag-part-1"');
    await recordingApi.completeClientUpload("tok-1", "rec-1", {
      parts: [{ partNumber: 1, etag }],
      durationSeconds: 12,
      sizeBytes: 5,
      mimeType: "video/webm",
    });

    assert.equal(calls.filter((c) => c.kind === "post").length, 3);
    assert.equal(calls.find((c) => c.kind === "fetch").method, "PUT");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("useClientMeetingRecording mixes room audio, chunks parts progressively, retries PUT, and completes on stop", async () => {
  const apiCalls = [];
  const uploadedParts = [];
  let putAttempts = 0;
  let audioSourcesCreated = 0;
  let audioContextClosed = false;
  let videoTrackStopped = false;
  let mediaRecorderInstance;

  const remoteAudioTrack = { id: "remote-aud-1", readyState: "live" };
  const localAudioTrack = { id: "local-aud-1", readyState: "live" };
  const listeners = new Map();
  const room = {
    localParticipant: {
      audioTrackPublications: new Map([
        ["mic", { trackSid: "mic", isMuted: false, track: { mediaStreamTrack: localAudioTrack } }],
      ]),
    },
    remoteParticipants: new Map([
      [
        "u2",
        {
          identity: "u2",
          audioTrackPublications: new Map([
            [
              "r-mic",
              {
                trackSid: "r-mic",
                source: "microphone",
                isSubscribed: true,
                isMuted: false,
                track: { mediaStreamTrack: remoteAudioTrack },
              },
            ],
          ]),
        },
      ],
    ]),
    on(event, fn) {
      listeners.set(event, fn);
    },
    off(event) {
      listeners.delete(event);
    },
  };

  const refs = [];
  let refIdx = 0;
  const { useClientMeetingRecording } = load(
    "features/meeting/hooks/useClientMeetingRecording.ts",
    {
      react: {
        useCallback: (fn) => fn,
        useEffect: () => {},
        useRef: (initial) => (refs[refIdx++] ??= { current: initial }),
        useState: (initial) => [typeof initial === "function" ? initial() : initial, () => {}],
      },
      "@livekit/components-react": { useRoomContext: () => room },
      "livekit-client": {
        RoomEvent: {
          TrackSubscribed: "trackSubscribed",
          TrackUnsubscribed: "trackUnsubscribed",
          TrackUnmuted: "trackUnmuted",
          TrackMuted: "trackMuted",
          LocalTrackPublished: "localTrackPublished",
          LocalTrackUnpublished: "localTrackUnpublished",
        },
        Track: {
          Kind: { Audio: "audio" },
          Source: { Microphone: "microphone", ScreenShareAudio: "screen_share_audio" },
        },
      },
      sonner: { toast: { success: () => {}, info: () => {}, error: () => {} } },
      "../utils/meeting-action-errors": { showMeetingActionError: () => {} },
      "../api/meeting-recording.api": {
        recordingApi: {
          initClientUpload: async (token, mimeType) => {
            apiCalls.push(["init", token, mimeType]);
            return {
              recordingId: "rec-client-1",
              uploadId: "up-1",
              s3Key: "recordings/m1/rec-client-1.webm",
              partSizeBytes: 10,
            };
          },
          getPartUploadUrl: async (_token, _id, partNumber) => {
            apiCalls.push(["part-url", partNumber]);
            return {
              url: `https://s3.test/part-${partNumber}`,
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              partNumber,
            };
          },
          completeClientUpload: async (_token, _id, payload) => {
            apiCalls.push(["complete", payload]);
            return { id: "rec-client-1", status: "COMPLETED" };
          },
          abortClientUpload: async (_token, _id, reason) => {
            apiCalls.push(["abort", reason]);
            return { id: "rec-client-1", status: "FAILED" };
          },
          pause: async () => {},
          resume: async () => {},
        },
        uploadPartToS3: async (url, blob) => {
          putAttempts += 1;
          if (putAttempts === 1) throw new Error("Transient network glitch");
          uploadedParts.push({ url, size: blob.size });
          return `"etag-${uploadedParts.length}"`;
        },
      },
    },
  );

  const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const origAudioContext = globalThis.AudioContext;
  const origMediaStream = globalThis.MediaStream;
  const origMediaRecorder = globalThis.MediaRecorder;
  const origNavMedia = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");

  let captureHandle;
  const fakeVideoTrack = {
    readyState: "live",
    getCaptureHandle: () => ({ handle: captureHandle, origin: "https://app.test" }),
    getSettings: () => ({ displaySurface: "browser" }),
    addEventListener: () => {},
    stop: () => {
      videoTrackStopped = true;
    },
  };

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: { origin: "https://app.test" },
      addEventListener: () => {},
      removeEventListener: () => {},
      setTimeout,
      clearTimeout,
    },
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      setCaptureHandleConfig: (cfg) => {
        captureHandle = cfg.handle;
      },
      getDisplayMedia: async () => ({
        getVideoTracks: () => [fakeVideoTrack],
        getTracks: () => [fakeVideoTrack],
      }),
    },
  });
  globalThis.AudioContext = class {
    state = "running";
    async resume() {}
    createMediaStreamDestination() {
      return { stream: { getAudioTracks: () => [{ id: "mixed-audio" }] } };
    }
    createMediaStreamSource() {
      audioSourcesCreated += 1;
      return { connect: () => {}, disconnect: () => {} };
    }
    createGain() {
      return { gain: { value: 0 }, connect: () => {}, disconnect: () => {} };
    }
    createOscillator() {
      return { start: () => {}, stop: () => {}, connect: () => {}, disconnect: () => {} };
    }
    async close() {
      audioContextClosed = true;
    }
  };
  globalThis.MediaStream = class {
    constructor(tracks) {
      this.tracks = tracks;
    }
    getTracks() {
      return this.tracks;
    }
  };
  globalThis.MediaRecorder = class {
    static isTypeSupported(mime) {
      return mime === "video/webm;codecs=vp9,opus";
    }
    constructor(_stream, opts) {
      this.mimeType = opts?.mimeType || "video/webm";
      this.state = "inactive";
      this.ondataavailable = null;
      this.onstop = null;
      mediaRecorderInstance = this;
    }
    start() {
      this.state = "recording";
    }
    pause() {
      this.state = "paused";
    }
    resume() {
      this.state = "recording";
    }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["123456"]) });
      this.onstop?.();
    }
  };

  try {
    const hook = useClientMeetingRecording("tok-1", () => {});
    await hook.start();
    assert.equal(audioSourcesCreated, 2);

    // Late-unmuting remote participant track should attach via TrackUnmuted.
    const unmutedHandler = listeners.get("trackUnmuted");
    assert.equal(typeof unmutedHandler, "function");
    unmutedHandler(
      { trackSid: "late-mic", kind: "audio", track: { mediaStreamTrack: { id: "late-aud", readyState: "live" } } },
      { identity: "u3" },
    );
    assert.equal(audioSourcesCreated, 3);

    // Emit 12 bytes (> partSizeBytes 10) -> triggers part 1 upload (with retry).
    mediaRecorderInstance.ondataavailable({ data: new Blob(["123456789012"]) });
    // Stop emits final 6 bytes (< partSizeBytes 10) -> flushes part 2 and completes.
    await hook.stop();

    assert.equal(putAttempts, 3); // 1 failed retry + 2 successful PUTs
    assert.equal(uploadedParts.length, 2);
    assert.equal(uploadedParts[0].size, 10);
    assert.equal(uploadedParts[1].size, 8); // remaining 2 + final 6
    const completeCall = apiCalls.find((c) => c[0] === "complete");
    assert.ok(completeCall);
    assert.equal(completeCall[1].parts.length, 2);
    assert.equal(videoTrackStopped, true);
    assert.equal(audioContextClosed, true);
  } finally {
    if (origWindow) Object.defineProperty(globalThis, "window", origWindow);
    else delete globalThis.window;
    if (origNavMedia) Object.defineProperty(navigator, "mediaDevices", origNavMedia);
    else delete navigator.mediaDevices;
    globalThis.AudioContext = origAudioContext;
    globalThis.MediaStream = origMediaStream;
    globalThis.MediaRecorder = origMediaRecorder;
  }
});

test("MeetingRecordingBanner displays multi-recorder count when > 1 user records", () => {
  const { MeetingRecordingBanner } = load(
    "features/meeting/components/room/meeting-recording-banner.tsx",
    {
      react: {
        ...React,
        useEffect() {},
        useRef: (initial) => ({ current: initial }),
        useState: (initial) => [typeof initial === "function" ? initial() : initial, () => {}],
      },
      sonner: { toast: { info: () => {}, success: () => {} } },
      "../../hooks/useMeetingRecording": {
        useMeetingRecordingStatus: () => ({
          query: {
            data: {
              recordingMode: "client",
              activeRecordersCount: 2,
              recording: {
                id: "r1",
                status: "RECORDING",
                startedAt: new Date().toISOString(),
                stoppedAt: null,
                stopRequestedAt: null,
                recordedSeconds: 5,
                segmentStartedAt: null,
              },
            },
          },
        }),
      },
    },
  );

  const html = renderToStaticMarkup(
    React.createElement(MeetingRecordingBanner, {
      joinToken: "tok-1",
      meetingId: "m-1",
    }),
  );
  assert.match(html, /REC \(2\)/);
});

test("ClientMeetingRecordingControls renders Start and Uploading recording states in client mode", () => {
  const { recordingButtonState } = load(
    "features/meeting/utils/recording-control-label.ts",
  );
  const idle = recordingButtonState(
    {
      recordingMode: "client",
      clientRecordingAvailable: true,
      recordingAvailable: false,
      recording: { id: "other-user-rec", status: "RECORDING" },
      myRecording: null,
      capabilities: {
        canStart: false,
        canStartClient: true,
        canStop: false,
        canStopClient: false,
      },
    },
    {
      checking: false,
      failed: false,
      starting: false,
      stopping: false,
      finalizing: false,
      transitioning: false,
      requesting: false,
    },
  );
  assert.equal(idle.disabled, false);
  assert.equal(idle.label, "Record");

  const finalizing = recordingButtonState(
    {
      recordingMode: "client",
      clientRecordingAvailable: true,
      recordingAvailable: false,
      myRecording: { id: "my-rec", status: "RECORDING", stopRequestedAt: null },
      capabilities: {
        canStart: false,
        canStartClient: false,
        canStop: false,
        canStopClient: true,
      },
    },
    {
      checking: false,
      failed: false,
      starting: false,
      stopping: false,
      finalizing: true,
      transitioning: false,
      requesting: false,
    },
  );
  assert.equal(finalizing.disabled, true);
  assert.equal(finalizing.label, "Uploading recording…");
});

test("ClientMeetingRecordingControls aborts orphaned server myRecording on stop when local session is inactive", async () => {
  const aborted = [];
  let refreshed = 0;
  const { ClientMeetingRecordingControls } = load(
    "features/meeting/components/room/client-meeting-recording-controls.tsx",
    {
      react: {
        ...React,
        useState: (initial) => [initial === null ? "stop" : initial, () => {}],
      },
      "@/components/ui/dialog": {
        Dialog: "dialog",
        DialogContent: "div",
        DialogDescription: "p",
        DialogTitle: "h2",
      },
      "../../hooks/useClientMeetingRecording": {
        useClientMeetingRecording: () => ({
          progress: { phase: "idle", recordingId: null, uploadingParts: 0, uploadedBytes: 0, pendingParts: 0 },
          isActive: false,
          isStarting: false,
          isFinalizing: false,
          start: async () => {},
          stop: async () => {
            throw new Error("should not call local stop when local session is idle");
          },
          pause: async () => {},
          resume: async () => {},
          abort: async () => {},
        }),
      },
      "../../api/meeting-recording.api": {
        recordingApi: {
          abortClientUpload: async (token, id, reason) => {
            aborted.push({ token, id, reason });
            return { id, status: "FAILED" };
          },
        },
      },
      "../../utils/meeting-action-errors": { showMeetingActionError: () => {} },
      "../common/meeting-room-control-button": { MeetingRoomControlButton: "button" },
      "../ui/meeting-form-controls": { MeetingButton: "button" },
      "./meeting-recording-requests": { MeetingRecordingRequests: "div" },
    },
  );

  const tree = ClientMeetingRecordingControls({
    joinToken: "tok-1",
    state: {
      recordingMode: "client",
      clientRecordingAvailable: true,
      recordingAvailable: false,
      myRecording: { id: "orphaned-rec", status: "RECORDING", stopRequestedAt: null },
      capabilities: { canStartClient: false, canStopClient: true },
    },
    isQueryPending: false,
    isQueryError: false,
    queryError: null,
    requestsPage: 1,
    setRequestsPage: () => {},
    requestPermission: { isPending: false, mutate: () => {} },
    answerPermissionRequest: { isPending: false, mutate: () => {} },
    onRefresh: () => {
      refreshed += 1;
    },
  });

  function findStopBtn(node) {
    if (!node || typeof node !== "object") return undefined;
    if (Array.isArray(node)) return node.map(findStopBtn).find(Boolean);
    if (node.props?.children === "Stop recording" && node.props?.onClick) return node;
    return findStopBtn(node.props?.children);
  }

  const stopBtn = findStopBtn(tree);
  assert.ok(stopBtn);
  await stopBtn.props.onClick();
  assert.deepEqual(aborted, [{ token: "tok-1", id: "orphaned-rec", reason: "UPLOAD_ABORTED" }]);
  assert.equal(refreshed, 1);
});
