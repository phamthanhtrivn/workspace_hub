import { meetingHttp as api } from "./meeting-http";
import { normalizeApiResponse } from "@/features/chat/api/chat.api";
import type {
  ClientRecordingCompletePayload,
  ClientRecordingCompleteResult,
  ClientRecordingInitResult,
  ClientRecordingPartUrlResult,
  MeetingRecording,
  RecordingLayout,
  RecordingPage,
  RecordingPermission,
  RecordingQuery,
  RecordingRoomStatus,
  RecordingCommandResult,
  RecordingSettings,
  RecordingPermissionRequest,
} from "../types/meeting-recording.types";

const root = "/api/meetings";
const file = (id: string) => `${root}/recordings/${encodeURIComponent(id)}`;
const room = (token: string) => `${root}/${encodeURIComponent(token)}`;

export const recordingApi = {
  requestPermission: async (token: string) =>
    normalizeApiResponse<RecordingPermissionRequest>(
      (await api.post(`${room(token)}/recordings/permission-requests`)).data,
    ).data,
  answerPermissionRequest: async (
    token: string,
    requestId: string,
    approve: boolean,
  ) =>
    api.patch(
      `${room(token)}/recordings/permission-requests/${encodeURIComponent(requestId)}`,
      { approve },
    ),
  status: async (token: string, requestsPage?: number) =>
    normalizeApiResponse<RecordingRoomStatus>(
      (
        await api.get(`${room(token)}/recordings/status`, {
          params:
            requestsPage && requestsPage > 1 ? { requestsPage } : undefined,
        })
      ).data,
    ).data,
  capturePermission: (token: string, enabled: boolean) =>
    enabled
      ? api.post(`${room(token)}/recordings/capture-permission`)
      : api.delete(`${room(token)}/recordings/capture-permission`),
  start: async (
    token: string,
    layout: RecordingLayout,
    key: string,
    captureTrackSid?: string,
  ) =>
    normalizeApiResponse<RecordingCommandResult>(
      (
        await api.post(
          `${room(token)}/recordings`,
          { layout, ...(captureTrackSid ? { captureTrackSid } : {}) },
          { headers: { "Idempotency-Key": key } },
        )
      ).data,
    ).data,
  stop: async (token: string, id: string, key: string) =>
    api.post(
      `${room(token)}/recordings/${encodeURIComponent(id)}/stop`,
      {},
      { headers: { "Idempotency-Key": key } },
    ),
  pause: async (token: string, id: string, key: string) =>
    api.post(
      `${room(token)}/recordings/${encodeURIComponent(id)}/pause`,
      {},
      { headers: { "Idempotency-Key": key } },
    ),
  resume: async (token: string, id: string, key: string) =>
    api.post(
      `${room(token)}/recordings/${encodeURIComponent(id)}/resume`,
      {},
      { headers: { "Idempotency-Key": key } },
    ),
  configure: async (token: string, settings: RecordingSettings) =>
    api.patch(`${room(token)}/recordings/settings`, settings),
  grant: async (token: string, userId: string, canRecord: boolean) =>
    api.patch(
      `${room(token)}/participants/${encodeURIComponent(userId)}/recording-permission`,
      { canRecord },
    ),
  list: async (params: RecordingQuery) =>
    normalizeApiResponse<RecordingPage>(
      (await api.get(`${root}/recordings`, { params })).data,
    ).data,
  detail: async (id: string) =>
    normalizeApiResponse<MeetingRecording>((await api.get(file(id))).data).data,
  url: async (id: string, download = false) =>
    normalizeApiResponse<{ url: string; expiresAt: string }>(
      (await api.post(`${file(id)}/${download ? "download" : "playback"}-url`))
        .data,
    ).data,
  rename: async (id: string, title: string) => api.patch(file(id), { title }),
  delete: async (id: string) => api.delete(file(id)),
  permissions: async (id: string) =>
    normalizeApiResponse<RecordingPermission[]>(
      (await api.get(`${file(id)}/permissions`)).data,
    ).data,
  share: async (id: string, userId: string, canDownload: boolean) =>
    api.put(`${file(id)}/permissions/${encodeURIComponent(userId)}`, {
      canView: true,
      canDownload,
    }),
  shareParticipants: async (id: string, canDownload: boolean) =>
    api.post(`${file(id)}/permissions/participants`, { canDownload }),
  revoke: async (id: string, userId: string) =>
    api.delete(`${file(id)}/permissions/${encodeURIComponent(userId)}`),
  initClientUpload: async (token: string, mimeType: string) =>
    normalizeApiResponse<ClientRecordingInitResult>(
      (await api.post(`${room(token)}/recordings/client/init`, { mimeType }))
        .data,
    ).data,
  getPartUploadUrl: async (
    token: string,
    recordingId: string,
    partNumber: number,
  ) =>
    normalizeApiResponse<ClientRecordingPartUrlResult>(
      (
        await api.post(
          `${room(token)}/recordings/${encodeURIComponent(recordingId)}/upload/part-url`,
          { partNumber },
        )
      ).data,
    ).data,
  completeClientUpload: async (
    token: string,
    recordingId: string,
    payload: ClientRecordingCompletePayload,
  ) =>
    normalizeApiResponse<ClientRecordingCompleteResult>(
      (
        await api.post(
          `${room(token)}/recordings/${encodeURIComponent(recordingId)}/upload/complete`,
          payload,
        )
      ).data,
    ).data,
  abortClientUpload: async (
    token: string,
    recordingId: string,
    reason?: string,
  ) =>
    normalizeApiResponse<RecordingCommandResult>(
      (
        await api.post(
          `${room(token)}/recordings/${encodeURIComponent(recordingId)}/upload/abort`,
          reason ? { reason } : {},
        )
      ).data,
    ).data,
};

export async function uploadPartToS3(url: string, blob: Blob): Promise<string> {
  const response = await fetch(url, {
    method: "PUT",
    body: blob,
  });
  if (!response.ok) {
    throw new Error(`Failed to upload recording part (${response.status})`);
  }
  const etag = response.headers.get("ETag") || response.headers.get("etag");
  if (!etag) {
    throw new Error(
      "S3 response did not expose ETag header. Verify bucket CORS ExposeHeaders includes ETag.",
    );
  }

  return etag;
}
