import type { Prisma } from '@prisma/client';
import type { ListRecordingsDto } from '../dto/meeting-recording.dto';
import { recordingError } from './meeting-recording.utils';

export const recordingInclude = {
  meeting: { select: { title: true, joinToken: true } },
  permissions: { select: { userId: true, canDownload: true } },
} satisfies Prisma.MeetingRecordingInclude;
export type RecordingWithAccess = Prisma.MeetingRecordingGetPayload<{
  include: typeof recordingInclude;
}>;

export function recordingListFilter(
  userId: string,
  query: ListRecordingsDto,
  meetingId = query.meetingId,
): Prisma.MeetingRecordingWhereInput {
  const fromDate = query.fromDate ? new Date(query.fromDate) : undefined;
  const toDate = query.toDate ? new Date(query.toDate) : undefined;
  if (
    (fromDate && !Number.isFinite(fromDate.getTime())) ||
    (toDate && !Number.isFinite(toDate.getTime())) ||
    (fromDate && toDate && fromDate >= toDate)
  )
    recordingError(
      400,
      'RECORDING_DATE_RANGE_INVALID',
      'Choose a valid recording date range.',
    );
  const access: Prisma.MeetingRecordingWhereInput =
    query.scope === 'owned'
      ? { ownerId: userId }
      : query.scope === 'shared'
        ? { ownerId: { not: userId }, permissions: { some: { userId } } }
        : {
            OR: [{ ownerId: userId }, { permissions: { some: { userId } } }],
          };

  return {
    AND: [access, { status: { not: 'DELETED' } }],
    ...(fromDate || toDate
      ? { requestedAt: { gte: fromDate, lt: toDate } }
      : {}),
    meetingId,
    ...(query.status ? { status: query.status } : {}),
    ...(query.search?.trim()
      ? { title: { contains: query.search.trim(), mode: 'insensitive' } }
      : {}),
  };
}

export function canDownloadRecording(
  recording: RecordingWithAccess,
  userId: string,
) {
  return (
    recording.ownerId === userId ||
    recording.permissions.some((p) => p.userId === userId && p.canDownload)
  );
}

export function presentRecording(
  recording: RecordingWithAccess,
  userId: string,
) {
  const owner = recording.ownerId === userId;

  return {
    id: recording.id,
    meetingId: recording.meetingId,
    joinToken: recording.meeting.joinToken,
    meetingTitle: recording.meeting.title,
    title: recording.title,
    ownerId: recording.ownerId,
    startedBy: recording.startedBy,
    stoppedBy: recording.stoppedBy,
    status: recording.status,
    layout: recording.layout,
    requestedAt: recording.requestedAt,
    startedAt: recording.startedAt,
    stoppedAt: recording.stoppedAt,
    completedAt: recording.completedAt,
    durationSeconds: recording.durationSeconds,
    sizeBytes: recording.sizeBytes?.toString() ?? null,
    failureCode: recording.failureCode,
    version: recording.version,
    capabilities: {
      canView: true,
      canDownload: canDownloadRecording(recording, userId),
      canManage: owner,
    },
  };
}
