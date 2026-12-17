import { MeetingRecording, MeetingRecordingJob, Prisma } from '@prisma/client';
import { lstat, unlink } from 'fs/promises';
import { resolve, sep } from 'path';
import { parseRecordingUploadState } from '../../../../infrastructure/s3/recording-multipart-upload';
import { S3Service } from '../../../../infrastructure/s3/s3.service';
import { PrismaService } from '../../../../prisma/prisma.service';
import { MeetingRecordingMediaService } from '../meeting-recording-media.service';
import {
  MeetingRecordingSegmentsService,
  RecordingJobPending,
} from '../meeting-recording-segments.service';
import { MeetingRecordingNotifier } from './recording-worker.notifier';

const DISCARDABLE_FAILURE_CODES = new Set([
  'START_CANCELLED',
  'QUEUE_TIMEOUT',
  'START_UNCONFIRMED',
  'RECORDING_CAPTURE_LOST',
  'RECORDING_UNAVAILABLE',
  'EGRESS_NOT_FOUND',
  'RECORDING_OUTPUT_INVALID',
]);

export class MeetingRecordingStorageHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
    private readonly notifier: MeetingRecordingNotifier,
    private readonly segments?: MeetingRecordingSegmentsService,
    private readonly media?: MeetingRecordingMediaService,
  ) {}

  async deleteRecording(recording: MeetingRecording) {
    if (!recording.s3Key) return;
    await this.abortPendingUploads(recording);
    if (recording.segmentKey) await this.cleanupSegments(recording);
    await this.s3.deleteFile(recording.s3Key);
    await this.deleteBackup(recording.s3Key);
  }

  async cleanup(recording: MeetingRecording) {
    if (recording.status === 'FAILED') {
      await this.cleanupFailed(recording);

      return;
    }
    if (recording.status === 'COMPLETED' || recording.status === 'DELETED') {
      await this.cleanupSegments(recording);
    }
  }

  async cleanupFailed(recording: MeetingRecording) {
    await this.media?.cleanup(recording.id);
    await this.abortPendingUploads(recording);
    if (
      recording.failureCode &&
      DISCARDABLE_FAILURE_CODES.has(recording.failureCode)
    ) {
      const segmentCount = await this.prisma.meetingRecordingSegment.count({
        where: { recordingId: recording.id },
      });
      if (segmentCount === 0) {
        const orphanKeys = new Set<string>();
        if (recording.segmentKey) orphanKeys.add(recording.segmentKey);
        if (recording.s3Key) orphanKeys.add(recording.s3Key);
        for (const key of orphanKeys) {
          await this.s3.deleteFile(key).catch(() => undefined);
          await this.deleteBackup(key).catch(() => undefined);
        }
      }
    }
  }

  async recover(
    recording: MeetingRecording,
    job: MeetingRecordingJob,
    leaseToken: string,
    signal: AbortSignal,
  ) {
    if (
      !['PROCESSING', 'PAUSING'].includes(recording.status) ||
      recording.failureCode !== 'UPLOAD_RECOVERY_PENDING' ||
      !recording.s3Key
    )
      return;
    const key = recording.segmentKey ?? recording.s3Key;
    if (job.requestHash && job.requestHash !== key)
      throw new RecordingJobPending('Recovery generation changed');
    const root = resolve(process.env.RECORDING_BACKUP_ROOT!);
    const path = resolve(root, key);
    if (!path.startsWith(root + sep))
      throw new Error('Backup path outside volume');
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink())
      throw new Error('Backup is not a regular file');
    const size = await this.s3.uploadRecordingBackup(path, key, {
      state: parseRecordingUploadState(job.uploadState),
      signal,
      onCheckpoint: async (state) => {
        signal.throwIfAborted();
        const saved = await this.prisma.meetingRecordingJob.updateMany({
          where: {
            id: job.id,
            leaseToken,
            state: 'RUNNING',
            recording: {
              status: { in: ['PROCESSING', 'PAUSING'] },
              segmentKey: recording.segmentKey,
              failureCode: 'UPLOAD_RECOVERY_PENDING',
            },
          },
          data: {
            uploadState: state
              ? ({
                  ...state,
                  progressAtMs: Date.now(),
                } as unknown as Prisma.InputJsonValue)
              : Prisma.DbNull,
          },
        });
        if (!saved.count)
          throw new Error('Recording recovery lease or permission revoked');
      },
    });
    signal.throwIfAborted();
    if ((await this.s3.getFileSize(key)) !== size)
      throw new Error('Backup upload size mismatch');
    if (recording.segmentKey) {
      if (!this.segments || !recording.livekitEgressId)
        throw new Error('Recording segment recovery unavailable');
      const fresh = await this.prisma.meetingRecording.findUniqueOrThrow({
        where: { id: recording.id },
      });
      if (
        fresh.segmentKey !== key ||
        fresh.failureCode !== 'UPLOAD_RECOVERY_PENDING'
      )
        return;
      if (
        await this.segments.complete(fresh, {
          egressId: recording.livekitEgressId,
          size,
          duration: recording.segmentDurationSeconds ?? 0,
          startedAt: recording.segmentStartedAt,
          stoppedAt: recording.stoppedAt ?? new Date(),
          updatedAt: recording.egressUpdatedAt,
        })
      ) {
        await this.notifier.publish(recording.id);
        await unlink(path).catch(() => undefined);
      }

      return;
    }
    const changed = await this.prisma.meetingRecording.updateMany({
      where: {
        id: recording.id,
        status: 'PROCESSING',
        failureCode: 'UPLOAD_RECOVERY_PENDING',
      },
      data: {
        status: 'COMPLETED',
        sizeBytes: size,
        completedAt: new Date(),
        failureCode: null,
        version: { increment: 1 },
      },
    });
    if (changed.count) {
      await this.notifier.publish(recording.id);
      await unlink(path).catch(() => undefined);
    } else {
      const current = await this.prisma.meetingRecording.findUnique({
        where: { id: recording.id },
      });
      if (current?.status === 'DELETED') {
        await this.s3.deleteFile(recording.s3Key);
        await this.deleteBackup(recording.s3Key);
      }
    }
  }

  async cleanupSegments(recording: MeetingRecording) {
    const merge = await this.prisma.meetingRecordingJob.findUnique({
      where: { recordingId_kind: { recordingId: recording.id, kind: 'MERGE' } },
    });
    const upload = parseRecordingUploadState(merge?.uploadState);
    if (
      upload &&
      upload.key === recording.s3Key &&
      recording.status === 'DELETED'
    )
      await this.s3.abortRecordingUpload(upload.key, upload.uploadId);
    const parts = await this.prisma.meetingRecordingSegment.findMany({
      where: { recordingId: recording.id },
    });
    const keys = new Set(parts.map((part) => part.s3Key));
    if (recording.segmentKey) keys.add(recording.segmentKey);
    for (const key of keys) {
      await this.s3.deleteFile(key);
      await this.deleteBackup(key);
    }
    await this.media?.cleanup(recording.id);
  }

  private async abortPendingUploads(recording: MeetingRecording) {
    const jobs = await this.prisma.meetingRecordingJob.findMany({
      where: {
        recordingId: recording.id,
        kind: { in: ['MERGE', 'RECOVER'] },
      },
      select: { id: true, uploadState: true },
    });
    for (const job of jobs) {
      const upload = parseRecordingUploadState(job.uploadState);
      if (!upload) continue;
      if (
        upload.key === recording.s3Key ||
        upload.key === recording.segmentKey
      ) {
        await this.s3
          .abortRecordingUpload(upload.key, upload.uploadId)
          .catch(() => undefined);
      }
      await this.prisma.meetingRecordingJob
        .updateMany({
          where: { id: job.id, state: { not: 'RUNNING' } },
          data: { uploadState: Prisma.DbNull },
        })
        .catch(() => undefined);
    }
  }

  private async deleteBackup(key: string) {
    if (!process.env.RECORDING_BACKUP_ROOT) return;
    const root = resolve(process.env.RECORDING_BACKUP_ROOT);
    const path = resolve(root, key);
    if (!path.startsWith(root + sep))
      throw new Error('Backup path outside volume');
    try {
      const stat = await lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink())
        throw new Error('Backup is not a regular file');
      await unlink(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}
