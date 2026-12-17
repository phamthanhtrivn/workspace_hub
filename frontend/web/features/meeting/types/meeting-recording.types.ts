export type RecordingStatus =
  | "STARTING"
  | "RECORDING"
  | "PAUSING"
  | "PAUSED"
  | "PROCESSING"
  | "COMPLETED"
  | "FAILED"
  | "DELETED";
export type RecordingLayout = "speaker" | "grid" | "screen";
export interface RecordingCommandResult {
  id: string;
  status: RecordingStatus;
}
export type RecordingTemplateLayout = RecordingLayout | `app:TR_${string}`;
export interface RecordingSettings {
  autoRecord: boolean;
  layout: RecordingLayout;
}

export interface MeetingRecording {
  id: string;
  meetingId: string;
  joinToken: string;
  meetingTitle: string;
  title: string;
  ownerId: string;
  startedBy: string;
  status: RecordingStatus;
  requestedAt: string;
  layout: RecordingTemplateLayout;
  startedAt: string | null;
  stoppedAt: string | null;
  completedAt: string | null;
  sizeBytes: string | null;
  durationSeconds: number | null;
  failureCode: string | null;
  capabilities: { canView: boolean; canDownload: boolean; canManage: boolean };
}

export interface RecordingRoomStatus {
  captureSubscribers?: { identity: string; recorder: boolean }[] | null;
  queuePosition?: number | null;
  queueExpiresAt?: string | null;
  needsRecordingPermission?: boolean;
  canRequestRecording?: boolean;
  recordingRequest?: RecordingPermissionRequest | null;
  recordingRequests?: RecordingPermissionRequest[];
  recordingRequestsTotal?: number;
  recordingRequestsPage?: number;
  recordingRequestsLimit?: number;
  recordingRequestsTotalPages?: number;
  meetingId: string;
  ownerId: string;
  recordingAvailable: boolean;
  unavailableReason: string | null;
  unavailableCode?: "RECORDING_UNAVAILABLE" | "RECORDING_NOT_CONFIGURED" | null;
  settings: RecordingSettings;
  pauseAvailable: boolean;
  customLayoutsAvailable: boolean;
  recording: {
    id: string;
    status: RecordingStatus;
    startedAt: string | null;
    stoppedAt: string | null;
    stopRequestedAt: string | null;
    failureCode?: string | null;
    version: number;
    layout: RecordingTemplateLayout;
    recordedSeconds: number;
    segmentStartedAt: string | null;
  } | null;
  capabilities: {
    canStart: boolean;
    canStop: boolean;
    canGrantRecord: boolean;
    canPause: boolean;
    canResume: boolean;
  };
}

export interface RecordingPermissionRequest {
  id: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";
  requestedAt: string;
  expiresAt: string;
  userId?: string;
  displayName?: string;
}

export interface RecordingPage {
  items: MeetingRecording[];
  page: number;
  totalPages: number;
  total: number;
}

export interface RecordingPermission {
  profile?: {
    fullName: string | null;
    email: string | null;
    avatarUrl?: string | null;
  } | null;
  userId: string;
  canDownload: boolean;
}

export interface RecordingQuery {
  fromDate?: string;
  /** Exclusive upper timestamp, derived from the end of the selected local date. */
  toDate?: string;
  page?: number;
  limit?: number;
  search?: string;
  scope?: "owned" | "shared" | "all";
  status?: RecordingStatus;
}
