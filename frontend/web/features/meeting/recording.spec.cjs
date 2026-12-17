const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const {
  createSourceLoader,
  repositoryRoot,
} = require("../../../../tests/support/typescript.cjs");
const projectRoot = path.join(repositoryRoot, "frontend/web");
const load = createSourceLoader(projectRoot);
function render(summary, extra = {}) {
  let creates = 0;
  const { MeetingRecordingSummary } = load(
    "features/meeting/components/recordings/meeting-recording-summary.tsx",
    {
      "../../hooks/use-meeting-summary": {
        useMeetingSummary: () => ({
          summary,
          loading: false,
          unavailable: false,
          creating: false,
          createError: false,
          refresh() {},
          create() {
            creates++;
          },
          ...extra,
        }),
      },
      "../ui/meeting-form-controls": {
        MeetingButton: ({ children, tone, loading, ...props }) =>
          React.createElement("button", props, children),
      },
      "@/lib/ai-feedback": {
        aiServiceMessage: (message, fallback) => message || fallback,
      },
    },
  );

  return {
    html: renderToStaticMarkup(
      React.createElement(MeetingRecordingSummary, {
        recordingId: "recording",
      }),
    ),
    creates,
  };
}

test("tab capture restricts subscriptions before publishing and preserves normal media", async () => {
  let sync;
  const rules = [];
  const local = {
    trackPublications: new Map([["mic", { trackSid: "mic" }]]),
    setTrackSubscriptionPermissions(all, entries) {
      rules.push({ all, entries });
    },
    async publishTrack(track, options) {
      assert.equal(rules.at(-1).all, false);
      const pub = { track, trackName: options.name, trackSid: "TR_tab" };
      local.trackPublications.set("tab", pub);
      sync();

      return pub;
    },
    async unpublishTrack() {
      local.trackPublications.delete("tab");
    },
  };
  const room = {
    localParticipant: local,
    remoteParticipants: new Map([["member", { identity: "member" }]]),
    on(_, fn) {
      sync = fn;
    },
  };
  const refs = [];
  let cursor = 0;
  const { useMeetingTabCapture } = load(
    "features/meeting/hooks/useMeetingTabCapture.ts",
    {
      react: {
        useCallback: (fn) => fn,
        useEffect: (fn) => fn(),
        useRef: (current) => (refs[cursor++] ??= { current }),
      },
      "@livekit/components-react": { useRoomContext: () => room },
      "livekit-client": {
        RoomEvent: {},
        Track: { Source: {} },
        LocalVideoTrack: class {
          stop() {}
        },
      },
      sonner: { toast: {} },
      "../api/meeting-recording.api": {
        recordingApi: { capturePermission: async () => {} },
      },
    },
  );
  let handle;
  const media = {
    setCaptureHandleConfig(config) {
      handle = config.handle;
    },
    getDisplayMedia: async () => ({
      getVideoTracks: () => [
        {
          getCaptureHandle: () => ({ handle, origin: "https://meeting.test" }),
          getSettings: () => ({ displaySurface: "browser" }),
          addEventListener() {},
        },
      ],
    }),
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "https://meeting.test" } },
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: media,
  });
  try {
    const hook = useMeetingTabCapture("room", () => {}, undefined, [
      { identity: "egress", recorder: true },
    ]);
    await hook.capture();
    assert.deepEqual(rules.at(-1).entries, [
      {
        participantIdentity: "member",
        allowAll: false,
        allowedTrackSids: ["mic"],
      },
      { participantIdentity: "egress", allowAll: true, allowedTrackSids: [] },
    ]);
    const allowed = rules.at(-1);
    cursor = 0;
    useMeetingTabCapture("room", () => {}, undefined, null);
    sync();
    assert.deepEqual(
      rules.at(-1),
      allowed,
      "temporary lookup failure preserves the last grant",
    );
    cursor = 0;
    useMeetingTabCapture("room", () => {}, undefined, []);
    assert.deepEqual(
      rules.at(-1).entries.map((p) => p.participantIdentity),
      ["member"],
    );
    await hook.release();
    assert.equal(rules.at(-1).all, true);
  } finally {
    delete navigator.mediaDevices;
    if (original) Object.defineProperty(globalThis, "window", original);
    else delete globalThis.window;
  }
});

test("recording controls distinguish pending startup, active capture and finalization", () => {
  const { recordingControlLabel } = load(
    "features/meeting/utils/recording-control-label.ts",
  );
  assert.equal(recordingControlLabel(null), "Record");
  assert.equal(
    recordingControlLabel({
      status: "STARTING",
      failureCode: "WAITING_FOR_CAPACITY",
    }),
    "Queued",
  );
  for (const [status, label] of [
    ["STARTING", "Starting…"],
    ["RECORDING", "Recording"],
    ["PAUSED", "Paused"],
    ["PROCESSING", "Processing…"],
  ])
    assert.equal(
      recordingControlLabel({ status, stopRequestedAt: null }),
      label,
    );
  assert.equal(
    recordingControlLabel({ status: "PROCESSING", stopRequestedAt: "now" }),
    "Stopping…",
  );
  assert.equal(
    recordingControlLabel({
      status: "PROCESSING",
      stopRequestedAt: "now",
      stoppedAt: "now",
    }),
    "Processing…",
  );
});

test("failed startup and in-progress merges have distinct actionable messages", () => {
  const { recordingFailureMessage } = load(
    "features/meeting/utils/recording-errors.ts",
  );
  assert.match(
    recordingFailureMessage("START_UNCONFIRMED", "FAILED"),
    /did not start/,
  );
  assert.match(
    recordingFailureMessage("RECORDING_CAPTURE_LOST", "FAILED"),
    /tab capture ended/,
  );
  assert.match(
    recordingFailureMessage("MERGE_PENDING", "PROCESSING"),
    /Combining/,
  );
  assert.doesNotMatch(
    recordingFailureMessage("MERGE_PENDING", "PROCESSING"),
    /failed|could not/,
  );
});

test("the in-room banner distinguishes stopping from verifying or combining the file", () => {
  const recording = {
    id: "recording",
    status: "PROCESSING",
    stopRequestedAt: "now",
    stoppedAt: null,
    failureCode: null,
  };
  const { MeetingRecordingBanner } = load(
    "features/meeting/components/room/meeting-recording-banner.tsx",
    {
      "../../hooks/useMeetingRecording": {
        useMeetingRecordingStatus: () => ({ query: { data: { recording } } }),
      },
      "../../utils/meeting-room.utils": { formatElapsedTime: () => "00:00" },
    },
  );
  const renderBanner = () =>
    renderToStaticMarkup(
      React.createElement(MeetingRecordingBanner, {
        joinToken: "meeting",
        meetingId: "meeting",
      }),
    );

  assert.match(renderBanner(), /Stopping recording/);
  recording.stoppedAt = "now";
  recording.failureCode = "VERIFYING_UPLOAD";
  assert.match(renderBanner(), /Verifying the video upload/);
  recording.failureCode = "MERGE_PENDING";
  assert.match(renderBanner(), /Combining recorded segments/);
});

test("disabled and unavailable AI keep a visible explanation without offering generation", () => {
  const disabled = render({
    enabled: false,
    status: "NOT_CREATED",
    canCreate: false,
  });
  assert.match(disabled.html, /Meeting summary/);
  assert.match(disabled.html, /not configured/);
  assert.doesNotMatch(disabled.html, /Summarize with AI/);
  const unavailable = render({
    enabled: true,
    availability: "UNAVAILABLE",
    status: "NOT_CREATED",
    canCreate: false,
  });
  assert.match(unavailable.html, /Check availability/);
  assert.doesNotMatch(unavailable.html, /Only the recording owner/);
});

test("only an eligible owner gets manual generation and rendering never starts a job", () => {
  const owner = render({
    enabled: true,
    status: "NOT_CREATED",
    canCreate: true,
  });
  assert.match(owner.html, /Summarize with AI/);
  assert.match(owner.html, /local speech service/);
  assert.doesNotMatch(owner.html, /Google/);
  assert.equal(owner.creates, 0);
  const shared = render({
    enabled: true,
    status: "NOT_CREATED",
    canCreate: false,
  });
  assert.match(shared.html, /Only the recording owner/);
  assert.doesNotMatch(shared.html, /Summarize with AI/);
});

test("saved content remains readable when processing is offline and user content is escaped", () => {
  const saved = render({
    enabled: true,
    availability: "UNAVAILABLE",
    status: "COMPLETED",
    canCreate: false,
    content: "<script>private text</script>",
  });
  assert.match(saved.html, /&lt;script&gt;private text&lt;\/script&gt;/);
  assert.doesNotMatch(saved.html, /Summarize with AI/);
});

test("running summaries cannot be regenerated and only failed eligible owners can retry", () => {
  const running = render({
    enabled: true,
    status: "RUNNING",
    stage: "TRANSCRIBING",
    transcribedChunks: 3,
    canCreate: true,
  });
  assert.match(running.html, /Transcribing/);
  assert.match(running.html, /Processed 3 segments/);
  assert.doesNotMatch(running.html, /Summarize with AI/);
  assert.match(
    render({ enabled: true, status: "FAILED", canCreate: true }).html,
    /Retry summary/,
  );
  assert.doesNotMatch(
    render({ enabled: true, status: "FAILED", canCreate: false }).html,
    /Retry summary/,
  );
});

function recordingControls({
  captureEnded = false,
  captureError,
  startError,
  statusQuery,
} = {}) {
  let releases = 0,
    stops = 0,
    errors = 0;
  const mutation = { isPending: false, mutate() {} };
  const { MeetingRecordingControls } = load(
    "features/meeting/components/room/meeting-recording-controls.tsx",
    {
      react: {
        ...React,
        useRef: (current) => ({ current }),
        useEffect() {},
        useState: (initial) => [initial === null ? "start" : initial, () => {}],
      },
      "../../utils/meeting-action-errors": {
        showMeetingActionError() {
          errors++;
        },
      },
      "@/components/ui/dialog": {
        Dialog: "dialog",
        DialogContent: "div",
        DialogTitle: "h2",
        DialogDescription: "p",
      },
      "@/store/store": { useAppSelector: () => "owner" },
      "../../hooks/useMeetingRecording": {
        useMeetingRecording: () => ({
          query: {
            data: {
              ownerId: "owner",
              recording: null,
              capabilities: { canStart: true },
              recordingAvailable: true,
            },
            ...statusQuery,
          },
          start: {
            ...mutation,
            async mutateAsync() {
              if (startError) throw startError;

              return { id: "accepted-recording", status: "STARTING" };
            },
          },
          stop: {
            ...mutation,
            async mutateAsync(value) {
              assert.equal(value.id, "accepted-recording");
              stops++;
            },
          },
          pause: mutation,
          resume: mutation,
          requestPermission: mutation,
          answerPermissionRequest: mutation,
        }),
      },
      "../../hooks/useMeetingTabCapture": {
        useMeetingTabCapture: () => ({
          async capture() {
            if (captureError) throw captureError;

            return "TR_synthetic";
          },
          async release() {
            releases++;
          },
          isCapturing: () => !captureEnded,
        }),
      },
      "../common/meeting-room-control-button": {
        MeetingRoomControlButton: "button",
      },
      "../ui/meeting-form-controls": { MeetingButton: "button" },
      "./meeting-recording-requests": { MeetingRecordingRequests: "div" },
    },
  );
  function findButton(node) {
    if (!node || typeof node !== "object") return undefined;
    if (Array.isArray(node)) return node.map(findButton).find(Boolean);
    if (node.props?.children === "Start recording" && node.props?.onClick)
      return node;

    return findButton(node.props?.children);
  }
  const controls = MeetingRecordingControls({
    joinToken: "meeting",
    meetingId: "meeting",
  });
  const button = findButton(controls);
  assert.ok(button);

  return {
    submit: button.props.onClick,
    recordButton: findElements(
      controls,
      (element) => typeof element.props?.label === "string",
    )[0].props,
    counts: () => ({ releases, stops, errors }),
  };
}

test("recording controls explain availability checks and status request failures", () => {
  const pending = recordingControls({
    statusQuery: { data: undefined, isPending: true },
  }).recordButton;
  assert.equal(pending.label, "Checking…");
  assert.equal(pending.disabled, true);
  assert.equal(pending.disabledReason, "Checking recording availability…");

  const failed = recordingControls({
    statusQuery: {
      data: undefined,
      isError: true,
      error: {
        isAxiosError: true,
        response: { data: { message: "Please sign in again." } },
      },
    },
  }).recordButton;
  assert.equal(failed.disabled, true);
  assert.equal(failed.disabledReason, "Please sign in again.");
});

test("capture ending during Start stops the accepted recording even before the query refreshes", async () => {
  const f = recordingControls({ captureEnded: true });
  await f.submit();
  assert.equal(f.counts().stops, 1);
});

test("repeated capture-ended callbacks send one Stop per accepted recording", async () => {
  const f = recordingControls({ captureEnded: true });
  await Promise.all([f.submit(), f.submit()]);
  assert.equal(f.counts().stops, 1);
});

test("cancelled capture is released and Start failures do not produce a second error toast", async () => {
  const cancelled = recordingControls({
    captureError: Object.assign(new Error("Picker cancelled"), {
      name: "NotAllowedError",
    }),
  });
  await cancelled.submit();
  assert.deepEqual(cancelled.counts(), { releases: 1, stops: 0, errors: 1 });
  const rejected = recordingControls({
    startError: new Error("Recorder unavailable"),
  });
  await rejected.submit();
  assert.deepEqual(rejected.counts(), { releases: 1, stops: 0, errors: 0 });
});

function findElements(node, predicate) {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node))
    return node.flatMap((child) => findElements(child, predicate));

  return [
    ...(predicate(node) ? [node] : []),
    ...findElements(node.props?.children, predicate),
  ];
}

test("recording permissions map view/download choices and lock editing for shared viewers", () => {
  const changes = [];
  const { RecordingPermissionSelect } = load(
    "features/meeting/components/recordings/recording-permission-select.tsx",
    { "../ui/meeting-form-controls": { MeetingSelect: "select" } },
  );
  const select = RecordingPermissionSelect({
    canDownload: false,
    onChange: (value) => changes.push(value),
    label: "Access",
  });
  select.props.onChange("download");
  select.props.onChange("view");
  assert.deepEqual(changes, [true, false]);
  const { RecordingAccessList } = load(
    "features/meeting/components/recordings/recording-access-list.tsx",
    {
      "@/features/user-setting/hooks/useUserSettingQueries": {
        useBulkUserProfilesByEmailsQuery: () => ({}),
      },
      "../ui/meeting-form-controls": {
        MeetingButton: "button",
        MeetingSelect: "select",
      },
      "@/components/common/user-avatar": { UserAvatar: "span" },
    },
  );
  const sharedTree = RecordingAccessList({
    isOwner: false,
    permissions: [{ userId: "viewer", canDownload: false }],
    loading: false,
    error: false,
    disabled: false,
    pendingAction: null,
    onPermissionChange() {},
    onRemove() {},
  });
  assert.ok(
    findElements(
      sharedTree,
      (node) => node.props?.label === "Recording permission for Shared account",
    )[0].props.disabled,
  );
  assert.ok(
    findElements(sharedTree, (node) => node.type === "button")[0].props
      .disabled,
  );
  const removed = [];
  const ownerChanges = [];
  const ownerTree = RecordingAccessList({
    isOwner: true,
    permissions: [{ userId: "viewer", canDownload: false }],
    loading: false,
    error: false,
    disabled: false,
    pendingAction: null,
    onPermissionChange: (...args) => ownerChanges.push(args),
    onRemove: (id) => removed.push(id),
  });
  findElements(
    ownerTree,
    (node) => node.props?.label === "Recording permission for Shared account",
  )[0].props.onChange(true);
  findElements(ownerTree, (node) => node.type === "button")[0].props.onClick();
  assert.deepEqual(ownerChanges, [["viewer", true]]);
  assert.deepEqual(removed, ["viewer"]);
});

test("recording menu preserves actions, pending states and owner permission hints", () => {
  const calls = [];
  const { MeetingRecordingCard } = load(
    "features/meeting/components/recordings/meeting-recording-card.tsx",
    {
      "@/features/user-setting/hooks/use-account-timezone": {
        useAccountTimezone: () => "Asia/Ho_Chi_Minh",
      },
      "@/components/ui/dropdown-menu": {
        DropdownMenu: "menu",
        DropdownMenuTrigger: "trigger",
        DropdownMenuContent: "content",
        DropdownMenuItem: "menuitem",
        DropdownMenuSeparator: "hr",
      },
      "../ui/meeting-form-controls": { MeetingButton: "button" },
      "@/lib/permission-feedback": {
        PERMISSION_REASON: {
          recordingManage: "Owner only",
          recordingDownload: "Download not allowed",
        },
      },
    },
  );
  const props = {
    recording: {
      title: "Demo",
      status: "COMPLETED",
      requestedAt: "2026-11-14T10:00:00Z",
      capabilities: { canManage: true, canDownload: true },
    },
    downloading: false,
    deleting: false,
    downloadDisabled: false,
    deleteDisabled: false,
    onWatch() {},
    onDownload() {},
    onShare: () => calls.push("share"),
    onRename: () => calls.push("rename"),
    onDelete: () => calls.push("delete"),
  };
  const owner = MeetingRecordingCard(props);
  const actions = findElements(owner, (node) => node.type === "menuitem");
  assert.equal(actions.length, 3);
  actions.forEach((action) => action.props.onClick());
  assert.deepEqual(calls, ["share", "rename", "delete"]);
  const viewer = MeetingRecordingCard({
    ...props,
    recording: {
      ...props.recording,
      capabilities: { canManage: false, canDownload: false },
    },
    deleting: true,
    deleteDisabled: true,
  });
  assert.ok(
    findElements(viewer, (node) => node.type === "menuitem").every(
      (action) => action.props.disabledReason === "Owner only",
    ),
  );
  assert.equal(
    findElements(viewer, (node) => node.type === "menuitem")[2].props.disabled,
    true,
  );
  assert.equal(
    findElements(
      viewer,
      (node) => node.props?.["aria-label"] === "More actions for Demo",
    )[0].props.disabled,
    true,
  );
});

test("recording pagination reuses common navigation and can show a single-page result count", () => {
  const { MeetingPagination } = load(
    "features/meeting/components/common/meeting-pagination.tsx",
    {
      "../ui/meeting-form-controls": { MeetingButton: "button" },
      "@/components/ui/button": { Button: "button" },
    },
  );
  const pageChanges = [];
  const tree = MeetingPagination({
    page: 1,
    limit: 12,
    total: 25,
    totalPages: 3,
    onPageChange: (value) => pageChanges.push(value),
  });
  findElements(
    tree,
    (node) => node.props?.["aria-label"] === "Next",
  )[0].props.onClick();
  assert.deepEqual(pageChanges, [2]);
  assert.equal(
    MeetingPagination({
      page: 1,
      limit: 12,
      total: 1,
      totalPages: 1,
      onPageChange() {},
    }),
    null,
  );
  const single = renderToStaticMarkup(
    MeetingPagination({
      page: 1,
      limit: 12,
      total: 1,
      totalPages: 1,
      showSinglePage: true,
      onPageChange() {},
    }),
  );
  assert.match(single, /Showing 1-1 of 1/);
});

test("inclusive local recording dates include the entire last day across daylight saving transitions", () => {
  const originalTZ = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    const { recordingDateBounds } = load(
      "features/meeting/utils/recording-date-filter.ts",
    );
    const spring = recordingDateBounds(
      {
        from: "2026-03-08",
        to: "2026-03-08",
      },
      "America/New_York",
    );
    assert.equal(
      new Date(spring.toDate) - new Date(spring.fromDate),
      23 * 60 * 60 * 1000,
    );
    const autumn = recordingDateBounds(
      {
        from: "2026-11-01",
        to: "2026-11-01",
      },
      "America/New_York",
    );
    assert.equal(
      new Date(autumn.toDate) - new Date(autumn.fromDate),
      25 * 60 * 60 * 1000,
    );
    assert.equal(
      recordingDateBounds({ from: "2026-11-15", to: "2026-11-14" }).invalid,
      true,
    );
    assert.equal(recordingDateBounds({ from: "", to: "" }).fromDate, undefined);
    assert.equal(recordingDateBounds({ from: "", to: "" }).toDate, undefined);
  } finally {
    if (originalTZ === undefined) delete process.env.TZ;
    else process.env.TZ = originalTZ;
  }
});

test("saved summary remains Ready while processing workers are unavailable", () => {
  const { meetingSummaryPresentation } = load(
    "features/meeting/utils/meeting-summary-presentation.ts",
  );
  assert.equal(
    meetingSummaryPresentation(
      { status: "COMPLETED", enabled: true, availability: "UNAVAILABLE" },
      false,
    ).label,
    "Ready",
  );
  assert.equal(
    meetingSummaryPresentation({ status: "RUNNING", enabled: true }, false)
      .label,
    "In progress",
  );
  assert.equal(
    meetingSummaryPresentation(undefined, true).label,
    "Unavailable",
  );
});

test("recording filters show Clear filters only for active filters and reset explicitly", () => {
  const { MeetingRecordingFilters } = load(
    "features/meeting/components/recordings/meeting-recording-filters.tsx",
    {
      "../ui/meeting-form-controls": {
        MeetingButton: "button",
        MeetingInput: "input",
      },
      "@/components/ui/custom/custom-date-picker": {
        CustomDatePicker: "date-picker",
      },
      "@/components/ui/custom/custom-select": { CustomSelect: "select" },
    },
  );
  let resets = 0;
  const props = {
    search: "",
    scope: "all",
    dates: { from: "", to: "" },
    invalidDates: false,
    onSearchChange() {},
    onScopeChange() {},
    onDatesChange() {},
    onReset() {
      resets++;
    },
  };
  assert.equal(
    findElements(
      MeetingRecordingFilters(props),
      (node) => node.type === "button",
    ).length,
    0,
  );
  for (const filter of [
    { search: "demo" },
    { scope: "owned" },
    { dates: { from: "2026-11-14", to: "" } },
    { dates: { from: "", to: "2026-11-14" } },
  ]) {
    const buttons = findElements(
      MeetingRecordingFilters({ ...props, ...filter }),
      (node) => node.type === "button",
    );
    assert.equal(buttons.length, 1);
    buttons[0].props.onClick();
  }
  assert.equal(resets, 4);
});

test("recording sharing selects an account before granting and retains it on failure", async () => {
  const users = [
    { id: "owner", email: "owner@example.test" },
    { id: "shared", email: "shared@example.test" },
    { id: "new", email: "new@example.test", avatarUrl: "private/avatar" },
  ];
  const cells = [];
  let cursor = 0;
  const { RecordingShareForm } = load(
    "features/meeting/components/recordings/recording-share-form.tsx",
    {
      react: {
        ...React,
        useState(initial) {
          const index = cursor++;
          if (!(index in cells)) cells[index] = initial;

          return [
            cells[index],
            (value) => {
              cells[index] = value;
            },
          ];
        },
      },
      "@/features/calendar/hooks/use-calendar-users": {
        useAttendeeSearch: () => ({ data: users }),
      },
      "@/components/ui/combobox": {
        Combobox: "combobox",
        ComboboxInput: "input",
        ComboboxContent: "popup",
        ComboboxList: "list",
        ComboboxItem: "option",
      },
      "../ui/meeting-form-controls": {
        MeetingButton: "button",
        MeetingSelect: "select",
      },
      "@/components/common/user-avatar": { UserAvatar: "avatar" },
    },
  );
  const grants = [];
  let reject = true;
  const props = {
    ownerId: "owner",
    sharedUserIds: new Set(["shared"]),
    disabled: false,
    granting: false,
    canDownload: false,
    onPermissionChange() {},
    async onGrant(id) {
      grants.push(id);
      if (reject) throw Error("Mock failure");
    },
  };
  const tree = () => {
    cursor = 0;

    return RecordingShareForm(props);
  };
  let form = tree();
  assert.equal(
    findElements(form, (node) => node.type === "button")[0].props.disabled,
    true,
  );
  const options = findElements(form, (node) => node.type === "option");
  assert.equal(options.length, 2);
  assert.equal(options[0].props.disabled, true);
  const combo = findElements(form, (node) => node.type === "combobox")[0];
  combo.props.onValueChange(users[1]);
  assert.equal(cells[1], null);
  combo.props.onValueChange(users[2]);
  combo.props.onInputValueChange(users[2].email, { reason: "item-press" });
  form = tree();
  await form.props.onSubmit({ preventDefault() {} });
  assert.equal(cells[1].id, "new");
  reject = false;
  await tree().props.onSubmit({ preventDefault() {} });
  assert.deepEqual(grants, ["new", "new"]);
  assert.equal(cells[0], "");
  assert.equal(cells[1], null);
});

test("recording access uses current profile photos with snapshot fallback", () => {
  const { RecordingAccessList } = load(
    "features/meeting/components/recordings/recording-access-list.tsx",
    {
      "@/features/user-setting/hooks/useUserSettingQueries": {
        useBulkUserProfilesByEmailsQuery: () => ({
          data: {
            success: true,
            data: [
              {
                email: "VIEWER@example.test",
                fullName: "Current name",
                avatarUrl: "private/current-avatar",
              },
            ],
          },
        }),
      },
      "../ui/meeting-form-controls": {
        MeetingButton: "button",
        MeetingSelect: "select",
      },
      "@/components/common/user-avatar": { UserAvatar: "avatar" },
    },
  );
  const tree = RecordingAccessList({
    isOwner: true,
    ownerProfile: {
      fullName: "Owner",
      email: "owner@example.test",
      avatarUrl: "private/owner-avatar",
    },
    permissions: [
      {
        userId: "viewer",
        canDownload: false,
        profile: {
          fullName: "Old name",
          email: "viewer@example.test",
          avatarUrl: "private/old-avatar",
        },
      },
    ],
    loading: false,
    error: false,
    disabled: false,
    pendingAction: null,
    onPermissionChange() {},
    onRemove() {},
  });
  const people = findElements(tree, (node) => node.props?.avatarUrl);
  assert.equal(people[0].props.avatarUrl, "private/owner-avatar");
  assert.equal(people[1].props.name, "Current name");
  assert.equal(people[1].props.avatarUrl, "private/current-avatar");
  const avatar = findElements(
    people[1].type(people[1].props),
    (node) => node.type === "avatar",
  )[0];
  assert.equal(avatar.props.src, "private/current-avatar");
});

test("queue position, countdown timer, timeout message and turn notification render accurately", () => {
  const { recordingControlLabel } = load(
    "features/meeting/utils/recording-control-label.ts",
  );
  const { recordingFailureMessage } = load(
    "features/meeting/utils/recording-errors.ts",
  );
  assert.equal(
    recordingControlLabel(
      { status: "STARTING", failureCode: "WAITING_FOR_CAPACITY" },
      2,
    ),
    "Queued (#2)",
  );
  assert.match(
    recordingFailureMessage("QUEUE_TIMEOUT", "FAILED"),
    /15-minute recording queue wait limit expired/,
  );

  let data = {
    queuePosition: 2,
    queueExpiresAt: new Date(Date.now() + 870_000).toISOString(),
    recording: {
      id: "rec-queue-1",
      status: "STARTING",
      failureCode: "WAITING_FOR_CAPACITY",
      stopRequestedAt: null,
      stoppedAt: null,
    },
  };
  const { MeetingRecordingBanner } = load(
    "features/meeting/components/room/meeting-recording-banner.tsx",
    {
      "../../hooks/useMeetingRecording": {
        useMeetingRecordingStatus: () => ({ query: { data } }),
      },
      "../../utils/meeting-room.utils": {
        formatElapsedTime: (secs) => `${Math.floor(secs / 60)}m`,
      },
    },
  );
  const html = renderToStaticMarkup(
    React.createElement(MeetingRecordingBanner, {
      joinToken: "meeting",
      meetingId: "meeting",
    }),
  );
  assert.match(html, /Queued \(#2 · 14m left\)\. Keep this tab open\./);
});

test("host recording permission dialog displays total requests (>50) and Previous/Next navigation", () => {
  const { MeetingRecordingRequests } = load(
    "features/meeting/components/room/meeting-recording-requests.tsx",
    {
      "@/components/ui/dialog": {
        Dialog: ({ open, children }) =>
          open
            ? React.createElement("div", { "data-dialog": true }, children)
            : null,
        DialogContent: ({ children }) =>
          React.createElement("div", null, children),
        DialogTitle: ({ children }) =>
          React.createElement("h2", null, children),
        DialogDescription: ({ children }) =>
          React.createElement("p", null, children),
      },
      "../ui/meeting-form-controls": {
        MeetingButton: ({ children, disabled }) =>
          React.createElement("button", { disabled }, children),
      },
      "../common/meeting-room-control-button": {
        MeetingRoomControlButton: ({ label }) =>
          React.createElement("button", null, label),
      },
    },
  );
  const html = renderToStaticMarkup(
    React.createElement(MeetingRecordingRequests, {
      state: {
        capabilities: { canGrantRecord: true },
        recordingRequestsTotal: 64,
        recordingRequestsPage: 1,
        recordingRequestsLimit: 20,
        recordingRequestsTotalPages: 4,
        recordingRequests: [
          {
            id: "req-1",
            status: "PENDING",
            requestedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            displayName: "Alice",
          },
          {
            id: "req-2",
            status: "PENDING",
            requestedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            displayName: "Bob",
          },
        ],
      },
      saving: false,
      onAnswer() {},
    }),
  );
  assert.match(html, /Requests \(64\)/);
  assert.match(html, /1 \/ 64/);
  assert.match(html, /63 other request\(s\) waiting\./);
  assert.match(html, /Previous/);
  assert.match(html, /Next/);
});

test("deferring permission dialog keeps current batch dismissed on expiry but reopens for a new requester", () => {
  let slots = [];
  let slotIdx = 0;
  let effects = [];
  const { MeetingRecordingRequests } = load(
    "features/meeting/components/room/meeting-recording-requests.tsx",
    {
      react: {
        ...React,
        useRef: (init) => (slots[slotIdx++] ??= { current: init }),
        useState: (init) => {
          const i = slotIdx++;
          if (!(i in slots))
            slots[i] = typeof init === "function" ? init() : init;
          const set = (next) => {
            slots[i] = typeof next === "function" ? next(slots[i]) : next;
          };

          return [slots[i], set];
        },
        useEffect: (fn) => {
          effects.push(fn);
        },
      },
      "@/components/ui/dialog": {
        Dialog: ({ open, children }) =>
          React.createElement("div", { "data-open": open }, children),
        DialogContent: ({ children }) =>
          React.createElement("div", null, children),
        DialogTitle: ({ children }) =>
          React.createElement("h2", null, children),
        DialogDescription: ({ children }) =>
          React.createElement("p", null, children),
      },
      "../ui/meeting-form-controls": {
        MeetingButton: ({ children, onClick }) =>
          React.createElement("button", { onClick }, children),
      },
      "../common/meeting-room-control-button": {
        MeetingRoomControlButton: ({ label }) =>
          React.createElement("button", null, label),
      },
    },
  );
  const renderWith = (reqs, total = reqs.length) => {
    slotIdx = 0;
    effects = [];
    const tree = MeetingRecordingRequests({
      state: {
        capabilities: { canGrantRecord: true },
        recordingRequestsTotal: total,
        recordingRequestsPage: 1,
        recordingRequestsLimit: 20,
        recordingRequests: reqs.map((id) => ({
          id,
          status: "PENDING",
          requestedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          displayName: id,
        })),
      },
      saving: false,
      onAnswer() {},
    });
    effects.forEach((fn) => fn());

    return tree;
  };
  const isDialogOpen = (tree) =>
    findElements(tree, (el) => typeof el.props?.open === "boolean")[0]?.props
      .open;
  const clickLater = (tree) =>
    findElements(
      tree,
      (el) => el.props?.children === "Later",
    )[0].props.onClick();

  const initial = renderWith(["req-A", "req-B"]);
  assert.equal(isDialogOpen(initial), true);
  clickLater(initial);
  assert.equal(isDialogOpen(renderWith(["req-A", "req-B"])), false);

  // req-A expires -> req-B was already deferred so dialog remains closed
  renderWith(["req-B"]);
  assert.equal(isDialogOpen(renderWith(["req-B"])), false);

  // New req-C arrives -> dialog immediately reopens
  assert.equal(isDialogOpen(renderWith(["req-B", "req-C"])), true);

  // Dismiss single req-X, then req-X is replaced by req-Y at total = 1 -> reopens
  const single = renderWith(["req-X"]);
  clickLater(single);
  assert.equal(isDialogOpen(renderWith(["req-X"])), false);
  assert.equal(isDialogOpen(renderWith(["req-Y"])), true);
});
