import type { Prisma } from '@prisma/client';
import {
  RECORDING_CAPACITY_STATUSES,
  recordingError,
} from './meeting-recording.utils';

export async function shouldQueue(tx: Prisma.TransactionClient) {
  const slots = await availableSlots(tx);

  return slots <= 0 || Boolean(await firstWaiting(tx));
}

export function firstWaiting(tx: Prisma.TransactionClient) {
  return tx.meetingRecordingJob.findFirst({
    where: {
      kind: 'START',
      state: 'WAITING',
      recording: {
        status: 'STARTING',
        stopRequestedAt: null,
        meeting: { status: 'LIVE' },
      },
    },
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, recordingId: true },
  });
}

const DEFAULT_RECORDING_LIMIT = 3;

export async function availableSlots(tx: Prisma.TransactionClient) {
  const configured = Number(
    process.env.MEETING_RECORDING_MAX_CONCURRENT?.trim() || DEFAULT_RECORDING_LIMIT,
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
