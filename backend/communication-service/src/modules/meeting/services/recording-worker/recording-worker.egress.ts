import { Logger } from '@nestjs/common';
import { MeetingRecording, MeetingRecordingJob, Prisma } from '@prisma/client';
import { EgressInfo, EgressStatus } from 'livekit-server-sdk';
import { LiveKitService } from '../../../../infrastructure/livekit/livekit.service';
import { S3Service } from '../../../../infrastructure/s3/s3.service';
import { PrismaService } from '../../../../prisma/prisma.service';
import {
  ACTIVE_RECORDING_STATUSES,
  egressDate,
  recordingCapabilities,
} from '../../utils/meeting-recording.utils';
import { queueCancelReason } from '../../utils/recording-capacity';
import { recordingWorkerEvents } from '../../utils/recording-worker-events';
import {
  extractJobProgressAtMs,
  MeetingRecordingSegmentsService,
  RecordingJobPending,
} from '../meeting-recording-segments.service';
import { MeetingRecordingNotifier } from './recording-worker.notifier';

export const START_CONFIRMATION_TIMEOUT_MS = 10 * 60_000;
const RECOVERY_PROGRESS_TIMEOUT_MS = 30 * 60_000;

export class MeetingRecordingEgressHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly liveKit: LiveKitService,
    private readonly s3: S3Service,
    private readonly notifier: MeetingRecordingNotifier,
    private readonly logger: Logger,
    private readonly segments?: MeetingRecordingSegmentsService,
  ) {}

  outputKey(info: EgressInfo): string | undefined {
    if (info.request.case === 'egress') {
      const file = info.request.value.outputs.find(
        (output) => output.config.case === 'file',
      );
      if (file?.config.case === 'file') return file.config.value.filepath;
    }

    return info.fileResults[0]?.filename;
  }

  async ensureRecovery(recordingId: string) {
    const current = await this.prisma.meetingRecording.findUniqueOrThrow({
      where: { id: recordingId },
    });
    const key = current.segmentKey ?? current.s3Key;
    const job = await this.prisma.meetingRecordingJob.upsert({
      where: { recordingId_kind: { recordingId, kind: 'RECOVER' } },
      create: { recordingId, kind: 'RECOVER', requestHash: key },
      update: {},
    });
    if (
      job.requestHash !== undefined &&
      job.requestHash !== key &&
      job.state !== 'RUNNING'
    ) {
      await this.prisma.meetingRecordingJob.updateMany({
        where: { id: job.id, state: job.state, leaseToken: job.leaseToken },
        data: {
          requestHash: key,
          state: 'PENDING',
          attempts: 0,
          nextAttemptAt: new Date(),
          uploadState: Prisma.DbNull,
        },
      });

      return;
    }
    if (job.state === 'FAILED') {
      await this.notifier.fail(recordingId, 'UPLOAD_RECOVERY_FAILED');

      return;
    }
    const cutoffMs = Date.now() - RECOVERY_PROGRESS_TIMEOUT_MS;
    if (
      job.state === 'RUNNING' &&
      extractJobProgressAtMs(job.uploadState, job.updatedAt) < cutoffMs
    ) {
      await this.prisma.meetingRecordingJob.updateMany({
        where: { id: job.id, state: 'RUNNING', leaseToken: job.leaseToken },
        data: { state: 'FAILED', leaseToken: null, leaseUntil: null },
      });
      await this.notifier.fail(recordingId, 'UPLOAD_RECOVERY_FAILED', {
        version: current.version,
      });
    }
  }

  async applyEgress(info: EgressInfo) {
    let recording = await this.prisma.meetingRecording.findUnique({
      where: { livekitEgressId: info.egressId },
      include: { meeting: true },
    });
    if (!recording) {
      const key = this.outputKey(info);
      if (!key) return false;
      recording = await this.prisma.meetingRecording.findFirst({
        where: {
          OR: [{ s3Key: key }, { segmentKey: key }],
          meeting: { roomName: info.roomName },
        },
        include: { meeting: true },
      });
    }
    if (
      !recording ||
      recording.meeting.roomName !== info.roomName ||
      (recording.livekitEgressId && recording.livekitEgressId !== info.egressId)
    )
      return false;
    if (!ACTIVE_RECORDING_STATUSES.includes(recording.status)) {
      if (
        recording.status === 'DELETED' &&
        [
          EgressStatus.EGRESS_COMPLETE,
          EgressStatus.EGRESS_LIMIT_REACHED,
          EgressStatus.EGRESS_FAILED,
          EgressStatus.EGRESS_ABORTED,
        ].includes(info.status)
      ) {
        await this.prisma.meetingRecordingJob.upsert({
          where: {
            recordingId_kind: { recordingId: recording.id, kind: 'DELETE' },
          },
          create: { recordingId: recording.id, kind: 'DELETE' },
          update: {
            state: 'PENDING',
            attempts: 0,
            leaseToken: null,
            leaseUntil: null,
            nextAttemptAt: new Date(),
          },
        });
      }
      if (
        info.status === EgressStatus.EGRESS_ACTIVE ||
        info.status === EgressStatus.EGRESS_STARTING
      )
        await this.liveKit.stopRecording(info.egressId);

      return true;
    }
    const timestamp = info.updatedAt || info.endedAt || info.startedAt;
    if (timestamp && timestamp < recording.egressUpdatedAt) return true;
    if (
      recording.segmentKey &&
      (recording.status === 'PAUSED' ||
        recording.failureCode === 'MERGE_PENDING')
    )
      return true;
    const data: Parameters<
      typeof this.prisma.meetingRecording.update
    >[0]['data'] = {
      livekitEgressId: info.egressId,
      version: { increment: 1 },
      egressUpdatedAt: timestamp || recording.egressUpdatedAt,
    };
    const startedAt = egressDate(info.startedAt);
    if (startedAt) {
      if (recording.segmentKey) {
        data.segmentStartedAt = startedAt;
        if (!recording.startedAt) data.startedAt = startedAt;
      } else data.startedAt = startedAt;
    }

    if (
      info.status === EgressStatus.EGRESS_COMPLETE ||
      info.status === EgressStatus.EGRESS_LIMIT_REACHED
    ) {
      data.status =
        recording.pauseRequestedAt && !recording.stopRequestedAt
          ? 'PAUSING'
          : 'PROCESSING';
      data.stoppedAt =
        egressDate(info.endedAt) ?? recording.stoppedAt ?? new Date();
      const file = info.fileResults[0];
      if (info.backupStorageUsed) {
        data.failureCode = process.env.RECORDING_BACKUP_ROOT
          ? 'UPLOAD_RECOVERY_PENDING'
          : 'UPLOAD_BACKUP_REQUIRES_RECOVERY';
        data.status = process.env.RECORDING_BACKUP_ROOT
          ? recording.pauseRequestedAt && !recording.stopRequestedAt
            ? 'PAUSING'
            : 'PROCESSING'
          : 'FAILED';
        if (file) {
          data.sizeBytes = file.size;
          if (recording.segmentKey)
            data.segmentDurationSeconds = Number(file.duration) / 1_000_000_000;
          else data.durationSeconds = Number(file.duration / 1_000_000_000n);
        }
      } else if (
        !file ||
        !(recording.segmentKey ?? recording.s3Key) ||
        (file.filename !== (recording.segmentKey ?? recording.s3Key) &&
          file.filename !== recording.fileName &&
          !file.filename.endsWith(
            `/${recording.segmentKey ?? recording.s3Key}`,
          ))
      ) {
        data.status = 'FAILED';
        data.failureCode = 'RECORDING_OUTPUT_INVALID';
      } else {
        try {
          const size = await this.s3.getFileSize(
            (recording.segmentKey ?? recording.s3Key)!,
          );
          if (size <= 0n || (file.size > 0n && size !== file.size))
            throw new Error('size mismatch');
          if (recording.segmentKey) {
            if (!this.segments)
              throw new Error('Recording segment worker unavailable');
            const segmentPayload = {
              egressId: info.egressId,
              size,
              duration: Number(file.duration) / 1_000_000_000,
              startedAt,
              stoppedAt: egressDate(info.endedAt) ?? new Date(),
              updatedAt: timestamp,
            };
            let changed = await this.segments.complete(
              recording,
              segmentPayload,
            );
            if (!changed) {
              // Concurrent Pause/Stop during S3 size verification bumps version; reload once cleanly.
              const fresh = await this.prisma.meetingRecording.findUnique({
                where: { id: recording.id },
              });
              if (
                fresh &&
                fresh.version !== recording.version &&
                fresh.segmentKey === recording.segmentKey &&
                ACTIVE_RECORDING_STATUSES.includes(fresh.status) &&
                fresh.status !== 'PAUSED' &&
                fresh.failureCode !== 'MERGE_PENDING'
              ) {
                changed = await this.segments.complete(fresh, segmentPayload);
              }
            }
            if (changed) {
              recordingWorkerEvents.emit('wake');
              await this.notifier.publish(recording.id);
            }

            return true;
          }
          data.status = 'COMPLETED';
          data.sizeBytes = size;
          data.durationSeconds = Number(file.duration / 1_000_000_000n);
          data.completedAt = new Date();
          data.failureCode = null;
        } catch {
          data.failureCode = 'VERIFYING_UPLOAD';
          this.logger.warn({
            event: 'recording_output_pending',
            recordingId: recording.id,
            egressId: info.egressId,
            stage: 'VERIFY_UPLOAD',
          });
        }
      }
    } else if (
      info.status === EgressStatus.EGRESS_FAILED ||
      info.status === EgressStatus.EGRESS_ABORTED
    ) {
      data.status = 'FAILED';
      data.failureCode = 'EGRESS_FAILED';
      this.logger.warn({
        event: 'recording_egress_failed',
        recordingId: recording.id,
        egressId: info.egressId,
        stage: 'EGRESS',
        code: 'EGRESS_FAILED',
      });
      data.stoppedAt = egressDate(info.endedAt) ?? new Date();
    } else if (recording.pauseRequestedAt && !recording.stopRequestedAt) {
      data.status = 'PAUSING';
    } else if (
      recording.stopRequestedAt ||
      recording.status === 'PROCESSING' ||
      info.status === EgressStatus.EGRESS_ENDING
    ) {
      data.status = 'PROCESSING';
    } else if (info.status === EgressStatus.EGRESS_ACTIVE)
      data.status = 'RECORDING';
    else data.status = recording.status;

    if (
      data.status === recording.status &&
      (data.failureCode === undefined ||
        data.failureCode === recording.failureCode) &&
      recording.livekitEgressId === info.egressId &&
      timestamp === recording.egressUpdatedAt
    ) {
      if (data.failureCode === 'UPLOAD_RECOVERY_PENDING')
        await this.ensureRecovery(recording.id);

      return true;
    }
    const changed = await this.prisma.meetingRecording.updateMany({
      where: {
        id: recording.id,
        version: recording.version,
        status: { in: ACTIVE_RECORDING_STATUSES },
      },
      data,
    });
    if (changed.count) {
      if (data.failureCode === 'UPLOAD_RECOVERY_PENDING')
        await this.ensureRecovery(recording.id);
      if (data.stoppedAt) recordingWorkerEvents.emit('wake');
      await this.notifier.publish(recording.id);
    }

    return true;
  }

  startExpired(recording: MeetingRecording, dispatchedAt?: Date | null) {
    const since = dispatchedAt ?? recording.updatedAt ?? recording.requestedAt;

    return Date.now() - since.getTime() > START_CONFIRMATION_TIMEOUT_MS;
  }

  async expireStart(recording: MeetingRecording, dispatchedAt?: Date | null) {
    if (
      !dispatchedAt &&
      recording.segmentIndex > 0 &&
      !recording.livekitEgressId
    )
      return this.finishUndispatchedResume(recording);
    await this.notifier.fail(
      recording.id,
      dispatchedAt ? 'START_UNCONFIRMED' : 'RECORDING_UNAVAILABLE',
      {
        status: recording.status,
        version: recording.version,
      },
    );
  }

  async finishUndispatchedResume(recording: MeetingRecording) {
    const changed = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.meetingRecordingJob.updateMany({
        where: {
          recordingId: recording.id,
          kind: 'START',
          dispatchedAt: null,
          recording: {
            segmentIndex: recording.segmentIndex,
            livekitEgressId: null,
            status: { in: ['STARTING', 'PROCESSING'] },
          },
        },
        data: { state: 'DONE', leaseToken: null, leaseUntil: null },
      });
      if (!claimed.count) return false;
      const saved = await tx.meetingRecording.updateMany({
        where: {
          id: recording.id,
          status: { in: ['STARTING', 'PROCESSING'] },
          segmentIndex: recording.segmentIndex,
          livekitEgressId: null,
          jobs: { some: { kind: 'START', dispatchedAt: null } },
        },
        data: {
          status: 'PROCESSING',
          failureCode: 'MERGE_PENDING',
          segmentIndex: recording.segmentIndex - 1,
          segmentKey: null,
          stoppedAt: new Date(),
          stopRequestedAt: recording.stopRequestedAt ?? new Date(),
          version: { increment: 1 },
        },
      });
      if (!saved.count)
        throw new RecordingJobPending('Resume changed during cancellation');
      await tx.meetingRecordingJob.upsert({
        where: {
          recordingId_kind: { recordingId: recording.id, kind: 'MERGE' },
        },
        create: { recordingId: recording.id, kind: 'MERGE' },
        update: {},
      });

      return true;
    });
    if (changed) {
      recordingWorkerEvents.emit('wake');
      await this.notifier.publish(recording.id);
    }
  }

  async startJob(
    recording: MeetingRecording & {
      meeting: { status: string; roomName: string };
    },
    job: MeetingRecordingJob,
    leaseToken: string,
  ) {
    if (
      !['STARTING', 'PROCESSING'].includes(recording.status) ||
      recording.failureCode === 'MERGE_PENDING'
    )
      return;
    if (
      !job.dispatchedAt &&
      !recording.livekitEgressId &&
      recording.segmentIndex > 0 &&
      recording.stopRequestedAt
    ) {
      await this.finishUndispatchedResume(recording);

      return;
    }
    const infos =
      job.dispatchedAt || recording.livekitEgressId
        ? await this.liveKit.listRecordings(recording.meeting.roomName)
        : [];
    const existing = infos.find(
      (info) =>
        info.egressId === recording.livekitEgressId ||
        this.outputKey(info) === (recording.segmentKey ?? recording.s3Key),
    );
    if (existing) {
      await this.applyEgress(existing);

      return;
    }
    if (this.startExpired(recording, job.dispatchedAt)) {
      await this.expireStart(recording, job.dispatchedAt);

      return;
    }
    if (job.dispatchedAt || recording.livekitEgressId)
      throw new Error('Start may have been accepted; reconcile before retry');
    const participant = await this.prisma.meetingParticipant.findUnique({
      where: {
        meetingId_userId: {
          meetingId: recording.meetingId,
          userId: recording.controlRequestedBy ?? recording.startedBy,
        },
      },
    });
    if (
      recording.stopRequestedAt ||
      recording.meeting.status !== 'LIVE' ||
      !recordingCapabilities(participant ?? undefined).canStart
    ) {
      if (recording.segmentIndex > 0)
        await this.finishUndispatchedResume(recording);
      else await this.notifier.fail(recording.id, 'START_CANCELLED');

      return;
    }
    if (recording.layout.startsWith('app:')) {
      const publisher = await this.liveKit
        .createRoomServiceClient()
        .getParticipant(recording.meeting.roomName, recording.startedBy)
        .catch((error: unknown) => {
          if (
            error instanceof Error &&
            'code' in error &&
            error.code === 'not_found'
          )
            return null;
          throw error;
        });
      if (
        !publisher?.tracks.some(
          (track) =>
            track.sid === recording.layout.slice(4) &&
            track.name === 'meeting-tab-recording',
        )
      ) {
        if (recording.segmentIndex > 0)
          await this.finishUndispatchedResume(recording);
        else await this.notifier.fail(recording.id, 'RECORDING_CAPTURE_LOST');

        return;
      }
    }
    if (!(await this.liveKit.recordingReadiness()).ready)
      throw new RecordingJobPending('Waiting for recording service readiness');
    const dispatched = await this.prisma.meetingRecordingJob.updateMany({
      where: {
        id: job.id,
        leaseToken,
        state: 'RUNNING',
        recording: { status: 'STARTING', stopRequestedAt: null },
      },
      data: { dispatchedAt: new Date() },
    });
    if (!dispatched.count)
      throw new RecordingJobPending('Reload recording before dispatch');
    let egressInfo: EgressInfo;
    try {
      egressInfo = await this.liveKit.startRecording(
        recording.meeting.roomName,
        (recording.segmentKey ?? recording.s3Key)!,
        recording.layout,
      );
    } catch (error) {
      if (this.isDefiniteCapacityRejection(error)) {
        await this.prisma.meetingRecordingJob.updateMany({
          where: { id: job.id, leaseToken, state: 'RUNNING' },
          data: { dispatchedAt: null },
        });
        throw new RecordingJobPending('Egress worker at CPU capacity');
      }
      throw error;
    }
    await this.applyEgress(egressInfo);
  }

  private isDefiniteCapacityRejection(error: unknown) {
    if (!error || typeof error !== 'object') return false;
    const candidate = error as { code?: unknown; status?: unknown };

    return candidate.code === 'unavailable' && candidate.status === 503;
  }

  async stopJob(
    recording: MeetingRecording & { meeting: { roomName: string } },
  ) {
    const active = ACTIVE_RECORDING_STATUSES.includes(recording.status);
    if (
      active &&
      !recording.stopRequestedAt &&
      !(recording.status === 'PAUSING' && recording.pauseRequestedAt)
    )
      return;

    if (active && recording.failureCode === 'MERGE_PENDING') return;
    if (active && recording.failureCode === 'WAITING_FOR_CAPACITY') {
      if (recording.segmentIndex > 0)
        return this.finishUndispatchedResume(recording);
      await this.prisma.$transaction(async (tx) => {
        const waitingJob = await tx.meetingRecordingJob.findFirst({
          where: {
            recordingId: recording.id,
            kind: 'START',
            state: 'WAITING',
          },
        });
        if (!waitingJob) return;
        const reason =
          !recording.stoppedBy &&
          (await queueCancelReason(tx, {
            recording,
            updatedAt: waitingJob.updatedAt,
          })) === 'QUEUE_TIMEOUT'
            ? 'QUEUE_TIMEOUT'
            : 'START_CANCELLED';
        const cancelled = await tx.meetingRecordingJob.updateMany({
          where: { id: waitingJob.id, state: 'WAITING' },
          data: { state: 'DONE' },
        });
        if (!cancelled.count) return;
        await tx.meetingRecording.update({
          where: { id: recording.id },
          data: {
            status: 'FAILED',
            failureCode: reason,
            stoppedAt: new Date(),
            version: { increment: 1 },
          },
        });
      });
      await this.notifier.publish(recording.id);
      recordingWorkerEvents.emit('wake');

      return;
    }
    const infos = await this.liveKit.listRecordings(
      recording.livekitEgressId ? undefined : recording.meeting.roomName,
      recording.livekitEgressId ?? undefined,
    );
    const info = infos.find((candidate) =>
      recording.livekitEgressId
        ? candidate.egressId === recording.livekitEgressId
        : this.outputKey(candidate) ===
          (recording.segmentKey ?? recording.s3Key),
    );
    if (!info) {
      if (!active) return;

      if (
        recording.status === 'PROCESSING' &&
        recording.stopRequestedAt &&
        !recording.livekitEgressId &&
        !recording.startedAt &&
        !recording.failureCode &&
        recording.segmentIndex === 0
      ) {
        const start = await this.prisma.meetingRecordingJob.findUnique({
          where: {
            recordingId_kind: { recordingId: recording.id, kind: 'START' },
          },
          select: { dispatchedAt: true },
        });
        const confirmationStartedAt =
          start?.dispatchedAt ?? recording.requestedAt;
        const startupExpired =
          Date.now() - confirmationStartedAt.getTime() >
          START_CONFIRMATION_TIMEOUT_MS;
        if (
          startupExpired &&
          (await this.notifier.fail(recording.id, 'START_UNCONFIRMED', {
            status: 'PROCESSING',
            version: recording.version,
          }))
        )
          return;
      }
      throw new Error('waiting for egress');
    }
    const latest = [
      EgressStatus.EGRESS_STARTING,
      EgressStatus.EGRESS_ACTIVE,
    ].includes(info.status)
      ? await this.liveKit.stopRecording(info.egressId)
      : info;
    await this.applyEgress(latest);
    if (
      active &&
      [
        EgressStatus.EGRESS_STARTING,
        EgressStatus.EGRESS_ACTIVE,
        EgressStatus.EGRESS_ENDING,
      ].includes(latest.status)
    )
      throw new RecordingJobPending('Waiting for Egress to finish stopping');
  }
}
