# Implementation Plan: Meeting Screen Share Layout, Client-Side S3 Recording & Realtime Socket Optimization

## Goal
Resolve three interconnected meeting and realtime issues in WorkspaceHub:
1. **Screen Share Layout (15.6" laptop fit):** Refactor the active screen-share stage so both presenter and viewers see the full shared screen + participant strip inside the viewport without vertical scrolling (Google Meet style).
2. **Client-Side Recording with Direct S3 Upload:** Offload recording encoding and S3 upload from server-side LiveKit Egress to browser `MediaRecorder` + progressive S3 Multipart Upload via presigned URLs, eliminating server CPU/RAM and upload bandwidth bottlenecks and enabling unlimited concurrent recordings across meetings (and optionally multiple users in the same meeting).
3. **Realtime Concurrency Optimization (Multi-Meeting & Multi-Chat):** Eliminate $O(N)$ HTTP session checks to `user-service` and $O(N)$ per-socket PostgreSQL queries during Socket.IO broadcasts and 1-second idle polling, while preserving fail-closed session revocation semantics.

---

## Workstream 1: Compact Google Meet-Style Screen Share Layout

### Root Cause
- [meeting-room-content.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-room-content.tsx#L236-L246) wraps the stage in `overflow-y-auto` with a `min-h-full` child, so children have no upper height bound.
- [meeting-room-stage.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-room-stage.tsx#L31-L85) renders the active screen share with `w-full aspect-video max-h-full`. Because the parent uses `min-h-full`, `max-h-full` does not constrain height; on a 15.6" laptop (effective viewport ~1280×650–1536×730), the 16:9 share container expands to ~690–830px plus camera tiles (~120–160px), overflowing the ~480–560px stage height.

### Planned Changes
1. **[meeting-room-content.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-room-content.tsx)**
   - When `Boolean(activeScreenShareTrack)` is true:
     - Switch `<section ref={stageContainerRef}>` from `overflow-y-auto` to `overflow-hidden` with tighter padding (`px-3 py-2 sm:px-4 sm:py-3`).
     - Switch the inner wrapper from `min-h-full` to `h-full min-h-0` so the stage receives a strict viewport-bounded height.
     - Keep participant pagination compact (`mt-2` instead of `mt-6`) when screen sharing is active.
   - Preserve existing outer room frame/borders and normal gallery scrolling when no screen share is active.
2. **[meeting-room-stage.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-room-stage.tsx)**
   - Refactor the `if (activeScreenShareTrack)` branch into a viewport-fitted split layout:
     - **Desktop / Laptop (`lg:` and up):** Horizontal flex (`flex h-full min-h-0 flex-row gap-3`):
       - **Primary Stage (`flex-1 min-h-0 min-w-0`):** Full available height/width container hosting `MeetingParticipantTile` (`isMainTile`, `isScreenShare`) with `VideoTrack` using `object-contain` so the entire shared screen fits without cropping or vertical scrolling.
       - **Right Filmstrip (`w-44 xl:w-52 shrink-0 min-h-0 overflow-y-auto`):** Vertical stack of compact 16:9 participant camera tiles (`flex flex-col gap-2`), independently scrollable when many participants join without affecting the shared screen.
     - **Compact / Narrow Screens (`< lg` or when side panel narrows the container):** Vertical flex (`flex h-full min-h-0 flex-col gap-2`):
       - **Primary Stage (`flex-1 min-h-0 min-w-0`):** Takes all remaining height.
       - **Bottom Strip (`h-24 sm:h-28 shrink-0 flex gap-2 overflow-x-auto`):** Single horizontal row of fixed-aspect camera tiles (`aspect-video h-full shrink-0`).
3. **[meeting-participant-tile.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-participant-tile.tsx)**
   - Add an optional `compact?: boolean` prop for filmstrip tiles when screen sharing is active:
     - Smaller avatar (`h-10 w-10` instead of `h-24 w-24`), tighter bottom name/audio badge (`bottom-1.5 left-1.5 right-1.5`, compact padding & text `text-xs`), and smaller top badges (`Pin`, `Hand`, action menu) so small filmstrip tiles remain clean and readable.
   - Remove unnecessary `lg:col-span-2 lg:row-span-2` side effects when rendered inside flex screen-share stage.
4. **Landing page check:**
   - [meetings-preview.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/landing/components/preview/meetings-preview.tsx) only previews the Meetings dashboard (upcoming/recent/stats), not the in-call screen share stage, so no landing preview changes are required.

---

## Workstream 2: Client-Side Recording + Direct S3 Multipart Upload

### Root Cause
- Backend capacity defaults to `MEETING_RECORDING_MAX_CONCURRENT = 3`, but only 1 `livekit-egress` container with `cpus: 4` is deployed ([backend/docker/realtime/compose.yml](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/docker/realtime/compose.yml#L34-L50)), and `egress.yaml` uses default `room_composite_cpu_cost` (~3–4 CPU per job). A second concurrent recording gets rejected with `503 Egress worker at CPU capacity`.
- Additionally, `meeting_recordings_one_active` unique index restricts the entire meeting to 1 active recording regardless of user.

### Target Architecture (Browser `MediaRecorder` → Direct S3 Multipart Upload)
1. **Capture & Local Encoding (Browser):**
   - Reuse the existing tab-capture flow (`getDisplayMedia` with `preferCurrentTab: true` + `setCaptureHandleConfig` verification) for the video track.
   - Mix **all meeting audio** cleanly via Web Audio API (`AudioContext` + `MediaStreamAudioDestinationNode`):
     - Remote participants' LiveKit audio tracks (`Track.Source.Microphone`, `Track.Source.ScreenShareAudio`) + local microphone track (if unmuted/available), dynamically attaching/detaching tracks on `RoomEvent.TrackSubscribed` / `TrackUnsubscribed` / `LocalTrackPublished`.
     - Combine captured video track + mixed audio destination track into a single `MediaStream`.
   - Record with `MediaRecorder` choosing best supported MIME type in order:
     1. `video/mp4;codecs=avc1,mp4a.40.2` (supported on modern Chrome/Edge)
     2. `video/webm;codecs=vp9,opus`
     3. `video/webm;codecs=vp8,opus`
     4. `video/webm`
   - Support **Pause / Resume** natively via `mediaRecorder.pause()` / `mediaRecorder.resume()` (zero server FFmpeg segment merging required!).
2. **Progressive Direct S3 Multipart Upload (Zero Server Bandwidth):**
   - As `MediaRecorder` emits chunks (`timeslice = 5000ms`), buffer them in memory until reaching `PART_SIZE` (e.g., **6 MB**, safely above S3's 5 MB minimum part size).
   - For each part:
     1. Request a short-lived presigned `UploadPart` URL from `communication-service`.
     2. Browser uploads the part directly to S3 via `PUT` (with exponential retry on transient network failures) and records `{ partNumber, etag }`.
   - On **Stop** (or tab capture ended / beforeunload fallback):
     1. Flush the final `MediaRecorder` buffer as the last part (S3 allows the final part to be `< 5 MB`, even for 1-part short recordings).
     2. Call `POST /api/meetings/:joinToken/recordings/:recordingId/upload/complete` with `{ parts: [{ partNumber, etag }], durationSeconds, sizeBytes, mimeType }`.
     3. Backend calls S3 `CompleteMultipartUpload` + `HeadObject` verification, marks recording `COMPLETED`, and emits `RECORDING_UPDATED` + `RECORDING_READY`.
   - On **Cancel / Fatal Failure**:
     - Call `POST /api/meetings/:joinToken/recordings/:recordingId/upload/abort` so backend aborts the S3 multipart upload and marks recording `FAILED`.
3. **Concurrency & Ownership Semantics:**
   - **Across meetings:** No `MEETING_RECORDING_MAX_CONCURRENT` cap or Egress CPU limit needed for client-upload recordings (unlimited concurrent meetings can record simultaneously).
   - **Within the same meeting:** Update `meeting_recordings_one_active` unique index via a new Prisma migration from `(meeting_id)` to `(meeting_id, started_by)` so multiple permitted users in the same meeting can also record simultaneously (each user still has at most 1 active recording per meeting to prevent accidental double-starts).
   - **Ownership:** Keep `ownerId = startedBy` for client-recorded files (or `meeting.createdBy` if host-owned policy is preferred — default to `startedBy` so each recorder owns and can share/delete their own recording; confirm before implementing).
   - **Backward Compatibility:** Keep existing Egress/worker playback, delete, rename, share, and AI summary flows working for already-saved recordings. Existing Egress endpoints can remain behind a feature flag or fallback (`MEETING_RECORDING_MODE=client|egress`, defaulting to `client`).

### Planned Backend Changes (`backend/communication-service`)
1. **Prisma Migration & Constraint:**
   - Add migration updating `meeting_recordings_one_active` partial unique index to `ON "meeting_recordings"("meeting_id", "started_by") WHERE "status" IN ('STARTING', 'RECORDING', 'PAUSING', 'PAUSED', 'PROCESSING')`.
   - Add optional `uploadId String? @map("upload_id")` column on `MeetingRecording` (or store in `MeetingRecordingJob.uploadState`) to track active S3 multipart `UploadId` for verification and abort/cleanup.
2. **[s3.service.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/infrastructure/s3/s3.service.ts)**
   - Add browser-facing S3 multipart helpers:
     - `createRecordingMultipartUpload(s3Key, mimeType)` → `{ uploadId }`
     - `generateRecordingPartUploadUrl(s3Key, uploadId, partNumber)` → `{ url, expiresAt }` (using `UploadPartCommand` + `getSignedUrl`)
     - `completeRecordingMultipartUpload(s3Key, uploadId, parts)` → verifies ETag/size via `HeadObjectCommand`
     - `abortRecordingMultipartUpload(s3Key, uploadId)`
   - Fix hardcoded `video/mp4` in `generateRecordingUrl(s3Key, download, options?: { mimeType?: string; fileName?: string })` so both `.mp4` and `.webm` recordings play inline and download with the right extension and `Content-Type`.
3. **[meeting-recording.controller.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/meeting/meeting-recording.controller.ts) & [meeting-recording.service.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/meeting/services/meeting-recording.service.ts)**
   - Add endpoints (all guarded by `RecordingAuthGuard` + participant/permission checks):
     - `POST :joinToken/recordings/client/init` → validates permission, creates `MeetingRecording` (`status: RECORDING`, `s3Key`, `mimeType`, `fileName`), initiates S3 multipart upload, returns `{ recordingId, uploadId, s3Key, partSizeBytes }`.
     - `POST :joinToken/recordings/:recordingId/upload/part-url` → validates actor (`startedBy === userId`) & active status, returns presigned `UploadPart` URL for `partNumber`.
     - `POST :joinToken/recordings/:recordingId/upload/complete` → validates actor & parts list, completes S3 multipart upload, verifies `HeadObject` size > 0, marks recording `COMPLETED` with `sizeBytes` & `durationSeconds`, emits realtime events.
     - `POST :joinToken/recordings/:recordingId/upload/abort` → aborts S3 multipart upload, marks recording `FAILED` (`UPLOAD_ABORTED`).
   - Update `status()` to return the current user's active recording (plus list/count of active recorders in the room so the recording banner still notifies everyone in the meeting that recording is active!).
   - Update `MeetingRecordingWorker.reconcile()` to auto-abort stale client uploads whose `status = RECORDING` and `updatedAt` exceeds a staleness window (e.g., 30 minutes without heartbeat/part-url activity) or after the meeting ends + grace period.
4. **S3 / MinIO CORS Verification:**
   - Ensure bucket CORS allows `PUT` from `FRONTEND_URL` and includes `ExposeHeaders: ["ETag"]` (required by browsers to read the `ETag` header from `UploadPart` responses).

### Planned Frontend Changes (`frontend/web/features/meeting`)
1. **New Hook: `hooks/useClientMeetingRecording.ts`**
   - Manages `AudioContext` room-audio + local-mic mixing, `MediaRecorder`, chunk buffering, progressive S3 multipart `PUT` uploads with retry, pause/resume, upload progress state (`uploadingParts`, `uploadedBytes`, `pendingParts`), and clean teardown.
   - Handles `beforeunload` warning while recording/finalizing upload is in progress.
2. **[meeting-recording.api.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/api/meeting-recording.api.ts)**
   - Add `initClientUpload`, `getPartUploadUrl`, `completeClientUpload`, `abortClientUpload`, plus a helper `uploadPartToS3(url, blob)` returning the response `ETag`.
3. **[meeting-recording-controls.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-recording-controls.tsx) & [meeting-recording-banner.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-recording-banner.tsx)**
   - Wire Start / Pause / Resume / Stop buttons to `useClientMeetingRecording`.
   - Show lightweight upload finalization status ("Uploading recording…") after Stop until `completeClientUpload` finishes.
   - Keep `MeetingRecordingBanner` showing when *any* participant in the meeting is currently recording (privacy notice).

---

## Workstream 3: Realtime Socket Session & Broadcast Optimization

### Root Cause
- [socket-session.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/common/auth/socket-session.ts#L72-L127) calls HTTP `POST /api/users/internal/sessions/authorize` on `user-service`:
  - Every `1000ms` per connected socket (`pollMilliseconds: 1000`).
  - On every incoming socket packet (`client.use`).
  - On every outgoing broadcast (`emitWithActiveSessions`), once **per recipient socket** ($O(N)$ HTTP calls per message/typing/reaction).
- [socket-event-emitter.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/socket/services/socket-event-emitter.ts#L54-L98) runs **1 PostgreSQL query per recipient socket** ($O(N)$ DB queries per broadcast).
- All 3 services (`communication-service`, `notification-service`, `project-service`) share the same `socket-session.ts` pattern and are tested together by [socket-session-recovery.test.mjs](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/tests/system/socket-session-recovery.test.mjs).

### Planned Changes
1. **Session Validation Coalescing + Revocation-Aware Cache (`socket-session.ts` + `session-redis.adapter.ts` across `communication-service`, `notification-service`, `project-service`):**
   - **In-flight deduplication:** Coalesce concurrent `assertActiveSession(identity)` calls for the same `${sub}:${sid}` into a single in-flight Promise (prevents duplicate HTTP calls when a user has multiple tabs or receives burst events).
   - **Revocation-aware short TTL cache (e.g., `15_000ms`):**
     - Enable the short TTL cache **only when `SessionRedisIoAdapter` is connected and subscribed** to `workspacehub:session-revoked` (using an explicit `setSessionRevocationListenerActive(true/false)` flag + immediate `evictSessionCache(userId, sessionId)` on every Redis revocation event, and clearing the cache if Redis disconnects).
     - When no Redis revocation subscriber is active (e.g., Redis outage or standalone `installSocketSessions(server)` in unit/system tests), TTL automatically falls back to `0` (strict per-call check) → **fail-closed security is 100% preserved** and [socket-session-recovery.test.mjs](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/tests/system/socket-session-recovery.test.mjs) continues passing without weakening assertions.
   - **Adaptive Polling Interval (`socket-session.constants.ts`):**
     - Keep `pollMilliseconds` configurable via env (`SOCKET_SESSION_POLL_MS`), using `30_000ms` when Redis revocation pub/sub is active (since token expiry already uses an exact `setTimeout` and revocation uses Redis pub/sub), and `5_000ms` fallback otherwise.
   - **Deduplicate per-socket session checks in `emitWithActiveSessions`:**
     - Group fetched sockets by `${identity.sub}:${identity.sid}` so a multi-tab user is checked at most once per broadcast, and skip redundant checks when cache is warm.
2. **Batch DB Authorization in [socket-event-emitter.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/socket/services/socket-event-emitter.ts):**
   - Add an optional `authorizeBatch?: (userIds: string[]) => Promise<Set<string>>` hook to `emitWithActiveSessions` (keeping the existing `authorize?: (userId: string) => Promise<void>` signature backward-compatible!).
   - In `SocketEventEmitter.emitToRooms`:
     - Extract the unique `userId`s of all matched sockets once.
     - Run **1 single batch Prisma query** instead of $N$ individual queries:
       - Meeting events: `prisma.meetingParticipant.findMany({ where: { meetingId, userId: { in: userIds } } })`
       - Channel events: `prisma.channelMember.findMany({ where: { channelId, userId: { in: userIds } } })` (respecting private channel access rules)
       - Direct conversation events: `prisma.directConversationParticipant.findMany({ where: { conversationId, userId: { in: userIds } } })`
     - Filter sockets by the returned authorized `Set<string>` and emit.
3. **Socket Room Cleanup on Meeting Unmount:**
   - Add `MeetingEvent.LEAVE` handler in [communication.gateway.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/socket/communication.gateway.ts) and emit it in `useMeetingSocket.ts` cleanup when leaving a meeting room so stale sockets do not linger in `meeting:<id>` rooms.

---

## Blast Radius & Existing Risks

### 1. Callers & Dependents
- **Workstream 1 (Screen Share UI):**
  - Direct callers: [meeting-room-content.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-room-content.tsx), [meeting-room-stage.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-room-stage.tsx), [meeting-participant-tile.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-participant-tile.tsx).
  - Indirect/hooks: [useMeetingParticipantGrid.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/hooks/useMeetingParticipantGrid.ts) (provides `activeScreenShareTrack`, `visibleCameraTracks`, pagination), `MeetingRoomSidePanel` (when Chat/Participants panel opens next to the stage, container width shrinks and must still fit without vertical scroll).
- **Workstream 2 (Client-Side Recording + Direct S3 Upload):**
  - Backend: [meeting-recording.controller.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/meeting/meeting-recording.controller.ts), [meeting-recording.service.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/meeting/services/meeting-recording.service.ts), [meeting-recording.worker.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/meeting/services/meeting-recording.worker.ts), [meeting-recording.utils.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/meeting/utils/meeting-recording.utils.ts), [s3.service.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/infrastructure/s3/s3.service.ts), `prisma/schema.prisma`, `prisma/recording-constraints.sql`.
  - Downstream consumers of `MeetingRecording`:
    - Playback & download: [meeting-recording-player.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/recordings/meeting-recording-player.tsx), `MeetingRecordingService.url()`.
    - AI Meeting Summary: [meeting-summary.service.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/meeting/services/meeting-summary.service.ts) and [backend/ai-service/api/src/modules/meeting-summary/pipeline.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/ai-service/api/src/modules/meeting-summary/pipeline.ts) (calls `summarySource()` → downloads presigned URL → runs FFmpeg `prepareAudioChunks`).
    - Frontend controls/hooks: [meeting-recording-controls.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-recording-controls.tsx), [meeting-recording-banner.tsx](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/components/room/meeting-recording-banner.tsx), [useMeetingTabCapture.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/hooks/useMeetingTabCapture.ts), [meeting-recording.api.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/frontend/web/features/meeting/api/meeting-recording.api.ts).
  - Tests: `meeting-recording.service.spec.ts`, `meeting-recording.worker.spec.ts`, `meeting-recording-segments.service.spec.ts`, `frontend/web/features/meeting/recording.spec.cjs`, `tests/system/meeting/recording.mjs`.
- **Workstream 3 (Realtime Socket Optimization):**
  - Shared auth layer across 3 services: `backend/communication-service`, `backend/notification-service`, `backend/project-service` (`src/common/auth/socket-session.ts`, `socket-session.constants.ts`, `session-redis.adapter.ts`).
  - Communication emitters: [socket-event-emitter.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/socket/services/socket-event-emitter.ts), [chat-socket.publisher.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/socket/chat/chat-socket.publisher.ts), [meeting-socket.handler.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/socket/meeting/meeting-socket.handler.ts), [communication.gateway.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/modules/socket/communication.gateway.ts).
  - Tests: `tests/system/socket-session-recovery.test.mjs`, `tests/system/project-socket-recovery.test.mjs`, `tests/system/gateway-and-sockets.mjs`, `frontend/web/features/chat/hooks/socket/useChatSocket.spec.cjs`.

### 2. Pre-existing Issues in the Touched Path
1. **Hardcoded `video/mp4` in `S3Service.generateRecordingUrl()`** ([s3.service.ts](file:///d:/HK1(2026-2027)/GraduationThesis/workspace_hub/backend/communication-service/src/infrastructure/s3/s3.service.ts#L75-L89)): Currently forces `ResponseContentType: 'video/mp4'` and `filename="meeting-recording.mp4"`. Must be updated to use the recording's stored `mimeType` and `fileName` so `.webm` client recordings play and download properly.
2. **S3 CORS `ExposeHeaders: ["ETag"]` requirement:** Browser S3 Multipart Upload requires reading the `ETag` response header from each `PUT` part request; if the S3/MinIO bucket CORS policy does not expose `ETag`, `completeMultipartUpload` will fail. Must verify/document CORS setup for both local MinIO and production S3.
3. **Browser `MediaRecorder` WebM seek duration metadata:** Chrome's `MediaRecorder` sometimes omits the `Duration` header in WebM containers (making the HTML `<video>` seek bar show `Infinity` until seeked). Prefer `video/mp4;codecs=avc1,mp4a.40.2` where supported, and store accurate `durationSeconds` in DB; optionally apply a lightweight WebM duration header fix if falling back to WebM.
4. **`socket-session-recovery.test.mjs` immediate-revocation assertion:** The test flips `active = false` milliseconds after connect without a Redis adapter and expects `emitWithActiveSessions` to immediately reject delivery. A naive unconditional cache would break this test and weaken non-Redis fail-closed behavior; gating cache TTL on an active Redis revocation subscriber avoids this completely.
5. **Private channel authorization edge case in `SocketEventEmitter`:** `this.access.assertPrivateAccess(channelId, userId)` checks channel visibility/membership (public vs private channel + space membership). Batch authorization in `SocketEventEmitter` must reuse or match `ChannelAccessService`'s exact public/private channel rules so public-channel space members are not mistakenly dropped and kicked private-channel members are not mistakenly delivered messages.
6. **Side panel + Screen Share width interaction:** Opening Chat or Participants side panel reduces the stage container width; using `@container/meeting-room` or responsive breakpoints ensures the filmstrip cleanly switches from right-side column to bottom strip when the stage becomes narrow.

### 3. Regression Checklist & Verification Commands
Run before and after implementation:
- **Frontend build & unit tests:**
  - `node tests/run-tests.mjs --project frontend/web --match meeting`
  - `node tests/run-tests.mjs --project frontend/web --match session-recovery`
  - `npm --prefix frontend/web run lint` & `npm --prefix frontend/web run build`
- **Backend unit & contract tests:**
  - `node tests/run-tests.mjs --project backend/communication-service --match recording`
  - `node tests/run-tests.mjs --suite system --match socket`
  - `npm --prefix backend/communication-service run build`
  - `npm --prefix backend/notification-service run build`
  - `npm --prefix backend/project-service run build`
- **Manual / Browser Verification:**
  1. Screen share on 1280×650 & 1366×768 viewports (both presenter and viewer, with side panel closed and open): zero vertical scrollbar on stage, full shared screen visible, filmstrip visible.
  2. Two users in different meetings (and two permitted users in the same meeting) recording simultaneously: both upload directly to S3, pause/resume, stop, play back in `MeetingRecordingPlayer`, download, and trigger AI meeting summary.
  3. Multiple concurrent meetings + active chat channels + typing indicators: verify smooth delivery, no `user-service` HTTP storm, and immediate disconnect on session revocation.

---

## Suggested Execution Order
1. **Phase 1 — Workstream 1 (Screen Share Layout):** Smallest, self-contained frontend change; immediate UX win.
2. **Phase 2 — Workstream 3 (Realtime Socket Optimization):** High-impact stability fix for multi-meeting & multi-chat; verify against `socket-session-recovery.test.mjs`.
3. **Phase 3 — Workstream 2 (Client-Side Recording + Direct S3 Multipart Upload):** Schema migration + S3 multipart presign endpoints + frontend `MediaRecorder`/Web Audio mixer + end-to-end verification.

---

## Open Decisions to Confirm Before Implementing Phase 3
1. **Same-meeting multi-recorder:** Should multiple permitted users in the *same* meeting be allowed to record simultaneously (changing unique index to `(meeting_id, started_by)`), or keep 1 active recording per meeting and only unlock unlimited concurrent recordings across *different* meetings? (Recommended: allow per-user per-meeting `(meeting_id, started_by)` since encoding & upload happen on each client.)
2. **Recording ownership for client recordings:** Should the user who recorded own their recording (`ownerId = startedBy`), or keep the meeting creator as owner (`ownerId = meeting.createdBy`)? (Recommended: `ownerId = startedBy` when multiple users in the same meeting can record.)
