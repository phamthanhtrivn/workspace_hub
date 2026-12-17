import { HttpException } from '@nestjs/common';
import {
  MeetingRecording,
  Prisma,
  MeetingParticipantStatus,
  MeetingRecordingStatus,
  MeetingRole,
} from '@prisma/client';

export const ACTIVE_RECORDING_STATUSES: MeetingRecordingStatus[] = [
  MeetingRecordingStatus.STARTING,
  MeetingRecordingStatus.RECORDING,
  MeetingRecordingStatus.PAUSING,
  MeetingRecordingStatus.PAUSED,
  MeetingRecordingStatus.PROCESSING,
];

export const CLIENT_RECORDING_LAYOUT = 'client';
export const CLIENT_RECORDING_PART_SIZE_BYTES = 6 * 1024 * 1024;
export const CLIENT_RECORDING_FAILURE_CODES = {
  UPLOAD_ABORTED: 'UPLOAD_ABORTED',
  OUTPUT_INVALID: 'RECORDING_OUTPUT_INVALID',
  START_CANCELLED: 'START_CANCELLED',
} as const;

export const RECORDING_CAPACITY_STATUSES = ACTIVE_RECORDING_STATUSES.filter(
  (status) => status !== MeetingRecordingStatus.PAUSED,
);

export function recordingSegmentKey(
  meetingId: string,
  recordingId: string,
  index: number,
) {
  return `recordings/${meetingId}/${recordingId}/part-${index.toString().padStart(4, '0')}.mp4`;
}

export function recordingError(
  status: number,
  code: string,
  message: string,
): never {
  throw new HttpException({ message, code }, status);
}

export function recordingCapabilities(
  participant:
    | {
        role: MeetingRole;
        status: MeetingParticipantStatus;
        canRecord: boolean;
      }
    | undefined,
  recording?: { startedBy: string; stopRequestedAt: Date | null } | null,
  userId?: string,
) {
  const joined = participant?.status === MeetingParticipantStatus.JOINED;
  const moderator =
    joined &&
    (participant.role === MeetingRole.HOST ||
      participant.role === MeetingRole.COHOST);
  const permitted = joined && (moderator || participant.canRecord);

  return {
    canStart: Boolean(permitted && !recording),
    canStop: Boolean(
      permitted &&
      recording &&
      !recording.stopRequestedAt &&
      (moderator || recording.startedBy === userId),
    ),
    canGrantRecord: Boolean(joined && participant.role === MeetingRole.HOST),
  };
}

export function egressDate(nanoseconds: bigint): Date | null {
  return nanoseconds > 0n ? new Date(Number(nanoseconds / 1_000_000n)) : null;
}

/** Manual stop and room shutdown use the same guarded transition. */
export async function enqueueRecordingStop(
  tx: Prisma.TransactionClient,
  recording: MeetingRecording,
  stoppedBy?: string,
  requestKey?: string,
) {
  const { id, version } = recording;
  const merge = recording.status === 'PAUSED' && Boolean(recording.segmentKey);
  const changed = await tx.meetingRecording.updateMany({
    where: {
      id,
      version,
      stopRequestedAt: null,
      status: { in: ACTIVE_RECORDING_STATUSES },
    },
    data: {
      stopRequestedAt: new Date(),
      stoppedBy,
      status: 'PROCESSING',
      ...(merge ? { failureCode: 'MERGE_PENDING' } : {}),
      version: { increment: 1 },
    },
  });
  if (!changed.count) return false;
  const kind = merge ? 'MERGE' : 'STOP';
  await tx.meetingRecordingJob.upsert({
    where: { recordingId_kind: { recordingId: id, kind } },
    create: { recordingId: id, kind, requestKey },
    update: {
      state: 'PENDING',
      attempts: 0,
      leaseToken: null,
      leaseUntil: null,
      nextAttemptAt: new Date(),
    },
  });

  return true;
}
