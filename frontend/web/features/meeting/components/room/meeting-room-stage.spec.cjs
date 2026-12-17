const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const {
  createSourceLoader,
  repositoryRoot,
} = require("../../../../../../tests/support/typescript.cjs");

const projectRoot = path.join(repositoryRoot, "frontend/web");
const load = createSourceLoader(projectRoot);

function createMockParticipant(identity, name) {
  return {
    identity,
    name,
    isLocal: identity === "user-1",
    isMicrophoneEnabled: true,
    isSpeaking: false,
    audioLevel: 0,
  };
}

function createTrackRef(identity, name, source) {
  return {
    participant: createMockParticipant(identity, name),
    source,
    publication: {
      trackSid: `TR_${identity}_${source}`,
      track: null,
      isMuted: true,
    },
  };
}

function loadStageWithStubTile() {
  const renderedTiles = [];
  const { MeetingParticipantTile } = load(
    "features/meeting/components/room/meeting-participant-tile.tsx",
    {
      "../common/meeting-user-avatar": {
        MeetingUserAvatar: ({ className, alt }) =>
          React.createElement("div", { "data-avatar": alt, className }),
      },
      "@livekit/components-react": {
        VideoTrack: ({ className }) =>
          React.createElement("video", { className }),
        isTrackReference: (ref) => Boolean(ref?.publication),
      },
      "@/features/meeting/hooks/useMeetingParticipantTile": {
        useMeetingParticipantTile: ({ trackRef }) => ({
          actionItems: [],
          actionMenuLabel: "Participant actions",
          AudioStatusIcon: () => React.createElement("svg"),
          audioStatusIconClassName: "h-4 w-4",
          avatarUrl: null,
          displayName: trackRef.participant.name,
          hasVideo: false,
          participantAudioLabel: "Microphone on",
          pinnedLabel: "Pinned",
          roleLabel: "Member",
          shouldShowSpeakingHighlight: false,
        }),
      },
      "../common/meeting-icon-dropdown": {
        MeetingIconDropdown: () => null,
      },
    },
  );

  const SpyTile = (props) => {
    renderedTiles.push(props);
    return React.createElement(MeetingParticipantTile, props);
  };

  const { MeetingRoomStage } = load(
    "features/meeting/components/room/meeting-room-stage.tsx",
    {
      "./meeting-participant-tile": {
        MeetingParticipantTile: SpyTile,
      },
    },
  );

  return { MeetingRoomStage, renderedTiles };
}

test("MeetingRoomStage renders viewport-fitted split layout and compact filmstrip tiles during screen share", () => {
  const { MeetingRoomStage, renderedTiles } = loadStageWithStubTile();
  const screenShareTrack = createTrackRef("user-1", "Presenter", "screen_share");
  const cameraTracks = [
    createTrackRef("user-1", "Presenter", "camera"),
    createTrackRef("user-2", "Viewer", "camera"),
  ];

  const html = renderToStaticMarkup(
    React.createElement(MeetingRoomStage, {
      activeScreenShareTrack: screenShareTrack,
      visibleCameraTracks: cameraTracks,
      participantGridClassName: "grid-gallery",
      participantTileFrameClassName: "frame-gallery",
      mutedParticipantIds: new Set(),
      pinnedParticipantId: null,
      getParticipantHandRaisedAt: () => null,
      isParticipantViewPreferencePending: () => false,
      onToggleParticipantAudioMute: () => {},
      onToggleParticipantPin: () => {},
    }),
  );

  assert.match(html, /flex-1 min-h-0/);
  assert.doesNotMatch(html, /lg:col-span-2 lg:row-span-2/);
  assert.doesNotMatch(html, /min-h-full flex-col justify-center gap-4/);

  const filmstripProps = renderedTiles.filter((t) => !t.isScreenShare);
  assert.equal(filmstripProps.length, 2);
  for (const tile of filmstripProps) {
    assert.equal(tile.compact, true);
  }
  assert.match(html, /h-10 w-10/);
  assert.match(html, /bottom-1\.5 left-1\.5 right-1\.5/);
});

test("MeetingRoomStage preserves gallery layout without compact tiles when screen share is inactive", () => {
  const { MeetingRoomStage, renderedTiles } = loadStageWithStubTile();
  const cameraTracks = [
    createTrackRef("user-1", "Presenter", "camera"),
    createTrackRef("user-2", "Viewer", "camera"),
  ];

  const html = renderToStaticMarkup(
    React.createElement(MeetingRoomStage, {
      activeScreenShareTrack: null,
      visibleCameraTracks: cameraTracks,
      participantGridClassName: "grid-gallery",
      participantTileFrameClassName: "frame-gallery",
      mutedParticipantIds: new Set(),
      pinnedParticipantId: null,
      getParticipantHandRaisedAt: () => null,
      isParticipantViewPreferencePending: () => false,
      onToggleParticipantAudioMute: () => {},
      onToggleParticipantPin: () => {},
    }),
  );

  assert.match(html, /class="grid-gallery"/);
  assert.match(html, /class="frame-gallery"/);
  assert.equal(renderedTiles.every((t) => !t.compact), true);
  assert.match(html, /h-24 w-24/);
  assert.match(html, /bottom-3 left-3 right-3/);
});

test("MeetingRoomContent switches stage container between viewport-bounded screen share and scrollable gallery", () => {
  const renderContent = (hasScreenShare) => {
    const { MeetingRoomContent } = load(
      "features/meeting/components/room/meeting-room-content.tsx",
      {
        "@livekit/components-react": {
          useConnectionState: () => "connected",
        },
        "@/store/store": {
          useAppSelector: (selector) => selector({ auth: { userId: "user-1" } }),
        },
        "@/features/meeting/components/common/meeting-alert-dialog": {
          MeetingAlertDialog: () => null,
        },
        "@/features/meeting/hooks/useMeetingChatNotificationPreference": {
          useMeetingChatNotificationPreference: () => ({
            chatMuted: false,
            isChatNotificationPreferencePending: false,
            setChatMuted: () => {},
          }),
        },
        "@/features/meeting/hooks/useMeetingParticipantGrid": {
          useMeetingParticipantGrid: () => ({
            canGoNext: false,
            canGoPrevious: false,
            currentParticipantPage: 1,
            goToNextParticipantPage: () => {},
            goToPreviousParticipantPage: () => {},
            participantCount: 2,
            participantGridClassName: "grid-gallery",
            participantTileFrameClassName: "frame-gallery",
            activeScreenShareTrack: hasScreenShare
              ? createTrackRef("user-1", "Presenter", "screen_share")
              : null,
            showParticipantPagination: true,
            totalParticipantPages: 2,
            visibleCameraTracks: [],
          }),
        },
        "@/features/meeting/hooks/useMeetingParticipantViewPreferences": {
          useMeetingParticipantViewPreferences: () => ({
            mutedParticipantIds: new Set(),
            pinnedParticipantId: null,
            isParticipantViewPreferencePending: () => false,
            toggleParticipantAudioMute: () => {},
            toggleParticipantPin: () => {},
          }),
        },
        "@/features/meeting/hooks/useMeetingHandStates": {
          useMeetingHandStates: () => ({
            currentUserHandRaisedAt: null,
            getParticipantHandRaisedAt: () => null,
            applyParticipantHandState: () => {},
          }),
        },
        "@/features/meeting/hooks/useMeetingRoomInteractions": {
          useMeetingRoomInteractions: () => ({
            isHandUpdatePending: false,
            isReactionPending: false,
            toggleHand: () => {},
            sendReaction: () => {},
          }),
        },
        "@/features/meeting/hooks/useMeetingRoomLifecycle": {
          useMeetingRoomLifecycle: () => ({
            autoAdmit: true,
            setAutoAdmit: () => {},
            chatEnabled: true,
            setChatEnabled: () => {},
            currentParticipantRole: "HOST",
            handleLeave: () => {},
            handleEndForEveryone: () => {},
            alertDialogProps: {},
            isLeavePending: false,
            isEndPending: false,
          }),
        },
        "@/features/meeting/hooks/useMeetingScreenShare": {
          useMeetingScreenShare: () => ({
            screenShareEnabled: true,
            setScreenShareEnabled: () => {},
            activeScreenShareUserId: hasScreenShare ? "user-1" : null,
            isLocalSharing: hasScreenShare,
            isScreenSharePending: false,
            canStartScreenShare: true,
            toggleScreenShare: () => {},
            alertDialogProps: {},
          }),
        },
        "@/features/meeting/hooks/useMeetingSocket": {
          useMeetingSocket: () => {},
        },
        "./meeting-room-audio-renderer": {
          MeetingRoomAudioRenderer: () => null,
        },
        "./meeting-room-footer": {
          MeetingRoomFooter: () => null,
        },
        "./meeting-recording-banner": {
          MeetingRecordingBanner: () => null,
        },
        "./meeting-room-reaction-overlay": {
          MeetingRoomReactionOverlay: () => null,
        },
        "./meeting-room-stage": {
          MeetingRoomStage: () => React.createElement("div", { "data-stage": "true" }),
        },
        "./side-panel/meeting-room-side-panel": {
          MeetingRoomSidePanel: () => null,
        },
        "@/components/ui/button": {
          Button: ({ children, ...props }) => React.createElement("button", props, children),
        },
      },
    );

    return renderToStaticMarkup(
      React.createElement(MeetingRoomContent, {
        meetingId: "meeting-1",
        joinToken: "join-token",
        participantRole: "HOST",
        initialAutoAdmit: true,
        initialChatEnabled: true,
        initialScreenShareEnabled: true,
        initialActiveScreenShareUserId: hasScreenShare ? "user-1" : null,
        initialScreenShareStartedAt: null,
        initialChatMuted: false,
        initialHandRaisedAt: null,
        settings: {
          cameraEnabled: true,
          microphoneEnabled: true,
          cameraDeviceId: "",
          microphoneDeviceId: "",
          autoAdmin: true,
          chatEnabled: true,
        },
      }),
    );
  };

  const sharingHtml = renderContent(true);
  assert.match(sharingHtml, /@container\/meeting-stage relative min-h-0 min-w-0 flex-1 overflow-hidden px-3 py-2/);
  assert.match(sharingHtml, /<div class="flex flex-col h-full min-h-0">/);
  assert.match(sharingHtml, /class="shrink-0 mt-2"/);

  const galleryHtml = renderContent(false);
  assert.match(galleryHtml, /@container\/meeting-stage relative min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-4/);
  assert.match(galleryHtml, /<div class="flex flex-col min-h-full justify-start lg:justify-center">/);
  assert.match(galleryHtml, /class="shrink-0 mt-6"/);
});
