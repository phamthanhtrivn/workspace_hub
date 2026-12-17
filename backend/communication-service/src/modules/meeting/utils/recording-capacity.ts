import type { Prisma, PrismaClient } from '@prisma/client';
import { MeetingEvent } from '../../socket/meeting/meeting-socket.events';
import type { MeetingRealtimeService } from '../services/meeting-realtime.service';
import {
  RECORDING_CAPACITY_STATUSES,
  enqueueRecordingStop,
  recordingError,
} from './meeting-recording.utils';
import { recordingWorkerEvents } from './recording-worker-events';

const DEFAULT_QUEUE_MAX_WAIT_MS = 15 * 60_000;

export function recordingQueueMaxWaitMs() {
  const configured = Number(
    process.env.MEETING_RECORDING_QUEUE_MAX_WAIT_MS?.trim(),
  );

  return Number.isSafeInteger(configured) && configured > 0
    ? configured
    : DEFAULT_QUEUE_MAX_WAIT_MS;
}

export async function shouldQueue(tx: Prisma.TransactionClient) {
  const slots = await availableSlots(tx);

  return slots <= 0 || Boolean(await firstWaiting(tx));
}

const waiting = {
  kind: 'START',
  state: 'WAITING',
  recording: {
    status: 'STARTING',
    stopRequestedAt: null,
    meeting: { status: 'LIVE' },
  },
} satisfies Prisma.MeetingRecordingJobWhereInput;

export async function queueStatus(
  tx: Prisma.TransactionClient,
  recordingId: string,
) {
  const job = await tx.meetingRecordingJob.findFirst({
    where: { ...waiting, recordingId },
    select: { id: true, updatedAt: true },
  });
  if (!job) return null;
  const ahead = await tx.meetingRecordingJob.count({
    where: {
      ...waiting,
      OR: [
        { updatedAt: { lt: job.updatedAt } },
        { updatedAt: job.updatedAt, id: { lt: job.id } },
      ],
    },
  });

  return {
    position: 1 + ahead,
    expiresAt: new Date(
      job.updatedAt.getTime() + recordingQueueMaxWaitMs(),
    ).toISOString(),
  };
}

export async function queuePosition(
  tx: Prisma.TransactionClient,
  recordingId: string,
) {
  return (await queueStatus(tx, recordingId))?.position ?? null;
}

export function firstWaiting(tx: Prisma.TransactionClient) {
  return tx.meetingRecordingJob.findFirst({
    where: waiting,
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    include: { recording: true },
  });
}

export async function queueCancelReason(
  tx: Prisma.TransactionClient,
  job: Pick<
    NonNullable<Awaited<ReturnType<typeof firstWaiting>>>,
    'updatedAt' | 'recording'
  >,
): Promise<'QUEUE_TIMEOUT' | 'START_CANCELLED' | null> {
  if (Date.now() - job.updatedAt.getTime() >= recordingQueueMaxWaitMs())
    return 'QUEUE_TIMEOUT';
  const { meetingId, startedBy, controlRequestedBy } = job.recording;
  const actor = await tx.meetingParticipant.findUnique({
    where: {
      meetingId_userId: { meetingId, userId: controlRequestedBy ?? startedBy },
    },
    select: { status: true, joinedAt: true },
  });
  if (
    actor?.status !== 'JOINED' ||
    Boolean(actor.joinedAt && actor.joinedAt > job.updatedAt)
  )
    return 'START_CANCELLED';

  return null;
}

export async function queueCancelled(
  tx: Prisma.TransactionClient,
  job: Pick<
    NonNullable<Awaited<ReturnType<typeof firstWaiting>>>,
    'updatedAt' | 'recording'
  >,
) {
  return Boolean(await queueCancelReason(tx, job));
}

export async function cancelParticipantQueuedRecordings(
  prisma: PrismaClient,
  realtime: MeetingRealtimeService,
  meetingId: string,
  userId: string,
) {
  const candidates = await prisma.meetingRecording.findMany({
    where: {
      meetingId,
      status: 'STARTING',
      failureCode: 'WAITING_FOR_CAPACITY',
      stopRequestedAt: null,
    },
  });
  const matching = candidates.filter(
    (item) => (item.controlRequestedBy ?? item.startedBy) === userId,
  );
  if (!matching.length) return;
  let changedAny = false;
  for (const recording of matching) {
    const changed = await prisma.$transaction((tx) =>
      enqueueRecordingStop(tx, recording, userId),
    );
    if (changed) {
      changedAny = true;
      realtime.emitMeetingEvent(meetingId, MeetingEvent.RECORDING_UPDATED, {
        meetingId,
        recordingId: recording.id,
        status: 'PROCESSING',
      });
    }
  }
  if (changedAny) recordingWorkerEvents.emit('wake');
}

const DEFAULT_RECORDING_LIMIT = 3;

export async function availableSlots(tx: Prisma.TransactionClient) {
  const configured = Number(
    process.env.MEETING_RECORDING_MAX_CONCURRENT?.trim() ||
      DEFAULT_RECORDING_LIMIT,
  );
  const limit =
    Number.isSafeInteger(configured) && configured >= 0
      ? configured
      : DEFAULT_RECORDING_LIMIT;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(61009001)`;
  const activeCount = await tx.meetingRecording.count({
    where: {
      status: { in: RECORDING_CAPACITY_STATUSES },
      // The Egress has ended by the time its output needs verification or assembly.
      OR: [
        { failureCode: null },
        {
          failureCode: {
            notIn: [
              'WAITING_FOR_CAPACITY',
              'VERIFYING_UPLOAD',
              'UPLOAD_RECOVERY_PENDING',
              'MERGE_PENDING',
            ],
          },
        },
      ],
    },
  });
  if (!limit)
    recordingError(503, 'RECORDING_UNAVAILABLE', 'Recording is disabled');

  return limit - activeCount;
}
