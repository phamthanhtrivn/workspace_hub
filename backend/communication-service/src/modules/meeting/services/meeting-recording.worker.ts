import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ClientKafka } from '@nestjs/microservices';
import { lastValueFrom, timeout } from 'rxjs';
import { randomUUID } from 'crypto';
import { resolve, sep } from 'path';
import { lstat, unlink } from 'fs/promises';
import { EgressInfo, EgressStatus } from 'livekit-server-sdk';
import {
  MeetingRecording,
  MeetingRecordingJob,
  MeetingRecordingStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { LiveKitService } from '../../../infrastructure/livekit/livekit.service';
import { S3Service } from '../../../infrastructure/s3/s3.service';
import { parseRecordingUploadState } from '../../../infrastructure/s3/recording-multipart-upload';
import {
  MeetingRecordingSegmentsService,
  RecordingJobPending,
} from './meeting-recording-segments.service';
import { MeetingRecordingMediaService } from './meeting-recording-media.service';
import { MeetingRecordingService } from './meeting-recording.service';
import { MeetingRealtimeService } from './meeting-realtime.service';
import { MeetingEvent } from '../../socket/meeting/meeting-socket.events';
import { recordingWorkerEvents } from '../utils/recording-worker-events';
import {
  ACTIVE_RECORDING_STATUSES,
  enqueueRecordingStop,
  egressDate,
  recordingCapabilities,
} from '../utils/meeting-recording.utils';

const START_CONFIRMATION_TIMEOUT_MS = 10 * 60_000;
const RECORDING_JOB_MAX_ATTEMPTS = 12;

@Injectable()
export class MeetingRecordingWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MeetingRecordingWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private readonly lanes = new Set<string>();
  private readonly abortControllers = new Set<AbortController>();
  private nextReconcileAt = 0;
  private nextAutoAt = 0;
  private autoCursor: string | undefined;
  private stopping = false;
  private readonly pendingWake = new Set<string>();
  private readonly wake = () => {
    // A command can commit after an active lane has already read its jobs.
    for (const lane of ['control', 'upload']) {
      if (this.lanes.has(lane)) this.pendingWake.add(lane);
    }
    void this.tick();
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly liveKit: LiveKitService,
    private readonly s3: S3Service,
    private readonly realtime: MeetingRealtimeService,
    @Inject('KAFKA_PRODUCER') private readonly kafka: ClientKafka,
    private readonly segments?: MeetingRecordingSegmentsService,
    private readonly media?: MeetingRecordingMediaService,
    private readonly recordings?: MeetingRecordingService,
  ) {}

  onModuleInit() {
    recordingWorkerEvents.on('wake', this.wake);
    this.timer = setInterval(() => {
      void this.tick();
    }, 5000);
    this.timer.unref();
  }

  onModuleDestroy() {
    recordingWorkerEvents.off('wake', this.wake);
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    for (const controller of this.abortControllers) controller.abort();
  }

  async tick() {
    if (this.stopping) return;
    const configured = this.liveKit.isRecordingConfigured();
    const role = process.env.MEETING_RECORDING_WORKER_ROLE || 'all';
    const tasks: Promise<void>[] = [];
    if (role === 'all' || role === 'control') {
      tasks.push(
        this.runLane('control', configured ? ['STOP', 'START'] : ['STOP'], 2),
      );
      tasks.push(
        this.runLane('maintenance', ['DELETE', 'NOTIFY', 'CLEANUP'], 2),
      );
      tasks.push(this.reconcileTick());
      if (
        configured &&
        this.recordings &&
        Date.now() >= this.nextAutoAt &&
        !this.lanes.has('auto')
      ) {
        this.nextAutoAt = Date.now() + 30_000;
        tasks.push(this.automaticTick());
      }
    }
    if (role === 'all' || role === 'upload')
      tasks.push(this.runLane('upload', ['RECOVER', 'MERGE'], 1));
    await Promise.allSettled(tasks);
  }

  private async runLane(name: string, kinds: string[], concurrency: number) {
    if (this.lanes.has(name) || this.stopping) return;
    this.lanes.add(name);
    try {
      if (kinds.includes('START') && this.recordings) {
        // Capacity checks must never block unrelated STOP jobs.
        await this.recordings.admitWaitingRecordings().catch(() => {
          this.logger.warn('Recording queue admission will retry');
        });
      }
      const jobs = await this.prisma.meetingRecordingJob.findMany({
        where: {
          kind: { in: kinds },
          OR: [
            { state: 'PENDING', nextAttemptAt: { lte: new Date() } },
            { state: 'RUNNING', leaseUntil: { lt: new Date() } },
          ],
        },
        orderBy: [{ kind: 'desc' }, { createdAt: 'asc' }],
        take: concurrency * 4,
      });
      for (
        let offset = 0;
        offset < jobs.length && !this.stopping;
        offset += concurrency
      )
        await Promise.allSettled(
          jobs
            .slice(offset, offset + concurrency)
            .map((job) => this.runJob(job)),
        );
    } catch {
      this.logger.warn(`Recording ${name} lane will retry`);
    } finally {
      this.lanes.delete(name);
      if (this.pendingWake.delete(name) && !this.stopping)
        void this.runLane(name, kinds, concurrency);
    }
  }

  private async reconcileTick() {
    if (this.lanes.has('reconcile') || Date.now() < this.nextReconcileAt)
      return;
    this.lanes.add('reconcile');
    this.nextReconcileAt = Date.now() + 30_000;
    try {
      await this.reconcile();
    } catch {
      this.logger.warn('Recording reconciliation will retry');
    } finally {
      this.lanes.delete('reconcile');
    }
  }

  async requestMeetingStop(meetingId: string) {
    const recordings = await this.prisma.meetingRecording.findMany({
      where: { meetingId, status: { in: ACTIVE_RECORDING_STATUSES } },
    });
    for (const recording of recordings) await this.queueStop(recording);
  }

  async requestAutomaticRecording(roomName?: string) {
    if (!this.recordings || !this.liveKit.isRecordingConfigured()) return;
    const meetings = await this.prisma.meeting.findMany({
      where: {
        roomName,
        status: 'LIVE',
        id: !roomName && this.autoCursor ? { gt: this.autoCursor } : undefined,
        autoRecord: true,
        recordings: { none: {} },
        participants: { some: { status: 'JOINED', role: 'HOST' } },
      },
      include: {
        participants: {
          where: { status: 'JOINED', role: 'HOST' },
          select: { userId: true },
        },
      },
      take: 20,
      orderBy: { id: 'asc' },
    });
    if (!roomName)
      this.autoCursor =
        meetings.length === 20 ? meetings[meetings.length - 1].id : undefined;
    for (const meeting of meetings) {
      if (
        !meeting.participants.some(
          (participant) => participant.userId === meeting.hostId,
        )
      )
        continue;
      try {
        if (
          !(await this.liveKit.isParticipantConnected(
            meeting.roomName,
            meeting.hostId,
          ))
        )
          continue;
        await this.recordings.start(
          meeting.joinToken,
          meeting.hostId,
          { layout: meeting.recordingLayout as 'speaker' | 'grid' | 'screen' },
          `auto-${meeting.id}`,
          true,
        );
      } catch {
        this.logger.warn(
          `Automatic recording ${meeting.id} will be checked again`,
        );
      }
    }
  }

  private async automaticTick() {
    this.lanes.add('auto');
    try {
      await this.requestAutomaticRecording();
    } catch {
      this.logger.warn('Automatic recording reconciliation will retry');
    } finally {
      this.lanes.delete('auto');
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
        // A failed egress can finish writing after deletion has already run.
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
            const changed = await this.segments.complete(recording, {
              egressId: info.egressId,
              size,
              duration: Number(file.duration) / 1_000_000_000,
              startedAt,
              stoppedAt: egressDate(info.endedAt) ?? new Date(),
              updatedAt: timestamp,
            });
            if (changed) {
              // The segment transaction released a slot and may have queued MERGE.
              recordingWorkerEvents.emit('wake');
              await this.publish(recording.id);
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
      await this.publish(recording.id);
    }

    return true;
  }

  private outputKey(info: EgressInfo): string | undefined {
    if (info.request.case === 'egress') {
      const file = info.request.value.outputs.find(
        (output) => output.config.case === 'file',
      );
      if (file?.config.case === 'file') return file.config.value.filepath;
    }

    return info.fileResults[0]?.filename;
  }

  private async ensureRecovery(recordingId: string) {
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
    if (job.state === 'FAILED')
      await this.fail(recordingId, 'UPLOAD_RECOVERY_FAILED');
  }

  private async reconcile() {
    const recordings = await this.prisma.meetingRecording.findMany({
      where: {
        status: { in: ACTIVE_RECORDING_STATUSES },
        NOT: [
          { status: 'PAUSED', meeting: { status: 'LIVE' } },
          {
            jobs: { some: { state: 'WAITING' } },
            meeting: { status: 'LIVE' },
            status: 'STARTING',
          },
        ],
      },
      include: { meeting: true },
      orderBy: { updatedAt: 'asc' },
      take: 50,
    });
    if (!recordings.length) return;
    let infoById: Map<string, EgressInfo> | undefined;
    try {
      const infos = await this.liveKit.listRecordings();
      infoById = new Map(infos.map((info) => [info.egressId, info]));
    } catch {
      this.logger.warn(
        'Egress unavailable; checking recording recovery and timeouts',
      );
    }
    for (const recording of recordings) {
      try {
        if (
          recording.meeting.status !== 'LIVE' &&
          !recording.stopRequestedAt &&
          recording.failureCode !== 'MERGE_PENDING'
        ) {
          await this.queueStop(recording);
          continue; // Reload the committed stop before applying a late completion.
        }
        if (recording.failureCode === 'UPLOAD_RECOVERY_PENDING') {
          await this.ensureRecovery(recording.id);
          continue;
        }
        if (recording.failureCode === 'MERGE_PENDING') {
          if (
            Date.now() -
              (
                recording.stopRequestedAt ??
                recording.stoppedAt ??
                recording.requestedAt
              ).getTime() >
            30 * 60_000
          )
            await this.fail(recording.id, 'PROCESSING_TIMEOUT');
          else {
            const job = await this.prisma.meetingRecordingJob.upsert({
              where: {
                recordingId_kind: { recordingId: recording.id, kind: 'MERGE' },
              },
              create: { recordingId: recording.id, kind: 'MERGE' },
              update: {},
            });
            if (job.state === 'DONE')
              await this.prisma.meetingRecordingJob.updateMany({
                where: {
                  id: job.id,
                  state: 'DONE',
                  recording: {
                    status: 'PROCESSING',
                    failureCode: 'MERGE_PENDING',
                  },
                },
                data: {
                  state: 'PENDING',
                  attempts: 0,
                  nextAttemptAt: new Date(),
                },
              });
            if (job.state === 'FAILED')
              await this.fail(recording.id, 'RECORDING_MERGE_FAILED');
          }
          continue;
        }
        if (recording.status === 'PAUSED') continue;
        const maxDuration =
          Number(process.env.MEETING_RECORDING_MAX_MINUTES || 120) * 60_000;
        if (
          !recording.stopRequestedAt &&
          (recording.segmentKey
            ? (recording.durationSeconds ?? 0) * 1000 +
                (recording.segmentStartedAt
                  ? Date.now() - recording.segmentStartedAt.getTime()
                  : 0) >=
              maxDuration
            : recording.startedAt &&
              Date.now() - recording.startedAt.getTime() >= maxDuration)
        )
          await this.queueStop(recording);
        if (recording.livekitEgressId && infoById) {
          // The SDK returns just one page of unfiltered Egress results.
          const egressId = recording.livekitEgressId;
          const onPage = infoById.get(egressId);
          const details = onPage
            ? [onPage]
            : await this.liveKit
                .listRecordings(undefined, egressId)
                .catch(() => undefined);
          const info = details?.find(
            (candidate) => candidate.egressId === egressId,
          );
          if (info) await this.applyEgress(info);
          else if (
            details &&
            Date.now() - recording.updatedAt.getTime() > 30 * 60_000
          )
            await this.fail(recording.id, 'EGRESS_NOT_FOUND', {
              status: recording.status,
              version: recording.version,
            });
        }
        if (recording.stopRequestedAt && !recording.stoppedAt) {
          // Older workers could complete the job before Egress finished stopping.
          await this.prisma.meetingRecordingJob.updateMany({
            where: {
              recordingId: recording.id,
              kind: 'STOP',
              state: 'DONE',
              recording: {
                status: 'PROCESSING',
                stoppedAt: null,
                failureCode: null,
              },
            },
            data: { state: 'PENDING', attempts: 0, nextAttemptAt: new Date() },
          });
        }
        if (recording.status === 'STARTING') {
          const start = await this.prisma.meetingRecordingJob.findUnique({
            where: {
              recordingId_kind: { recordingId: recording.id, kind: 'START' },
            },
          });
          if (this.startExpired(recording, start?.dispatchedAt))
            await this.expireStart(recording, start?.dispatchedAt);
        }
        if (
          (recording.status === 'PROCESSING' ||
            recording.status === 'PAUSING') &&
          recording.failureCode !== 'UPLOAD_RECOVERY_PENDING' &&
          Date.now() -
            (
              recording.stopRequestedAt ??
              recording.pauseRequestedAt ??
              recording.stoppedAt ??
              recording.requestedAt
            ).getTime() >
            30 * 60_000
        )
          await this.fail(recording.id, 'PROCESSING_TIMEOUT', {
            status: recording.status,
            failureCode: recording.failureCode,
            stopRequestedAt: recording.stopRequestedAt,
            pauseRequestedAt: recording.pauseRequestedAt,
          });
      } catch {
        this.logger.warn(`Recording ${recording.id} reconciliation will retry`);
      }
    }
  }

  private async queueStop(recording: MeetingRecording) {
    if (recording.failureCode === 'MERGE_PENDING') return;
    const changed = await this.prisma.$transaction((tx) =>
      enqueueRecordingStop(tx, recording),
    );
    if (changed) recordingWorkerEvents.emit('wake');
  }

  private async runJob(job: MeetingRecordingJob) {
    const leaseToken = randomUUID();
    const claim = await this.prisma.meetingRecordingJob.updateMany({
      where: {
        id: job.id,
        OR: [
          { state: 'PENDING', nextAttemptAt: { lte: new Date() } },
          { state: 'RUNNING', leaseUntil: { lt: new Date() } },
        ],
      },
      data: {
        state: 'RUNNING',
        attempts: { increment: 1 },
        leaseUntil: new Date(Date.now() + 120_000),
        leaseToken,
      },
    });
    if (!claim.count) return;
    const controller = new AbortController();
    this.abortControllers.add(controller);
    const heartbeat = setInterval(() => {
      void this.prisma.meetingRecordingJob
        .updateMany({
          where: { id: job.id, leaseToken, state: 'RUNNING' },
          data: { leaseUntil: new Date(Date.now() + 120_000) },
        })
        .then((result) => {
          if (!result.count) controller.abort();
        })
        .catch(() => controller.abort());
    }, 30_000);
    heartbeat.unref();
    try {
      // The dispatch checkpoint may have changed since the scheduler read this job.
      job = await this.prisma.meetingRecordingJob.findUniqueOrThrow({
        where: { id: job.id },
      });
      const recording = await this.prisma.meetingRecording.findUniqueOrThrow({
        where: { id: job.recordingId },
        include: { meeting: true },
      });
      if (job.kind === 'START') await this.startJob(recording, job, leaseToken);
      else if (job.kind === 'STOP') {
        await this.stopJob(recording);
      } else if (job.kind === 'DELETE' && recording.s3Key) {
        const recovery = await this.prisma.meetingRecordingJob.findUnique({
          where: {
            recordingId_kind: { recordingId: recording.id, kind: 'RECOVER' },
          },
        });
        const upload = parseRecordingUploadState(recovery?.uploadState);
        if (
          upload &&
          (upload.key === recording.s3Key ||
            upload.key === recording.segmentKey)
        )
          await this.s3.abortRecordingUpload(upload.key, upload.uploadId);
        if (recording.segmentKey) await this.cleanupSegments(recording);
        await this.s3.deleteFile(recording.s3Key);
        await this.deleteBackup(recording.s3Key);
      } else if (job.kind === 'RECOVER')
        await this.recover(recording, job, leaseToken, controller.signal);
      else if (job.kind === 'MERGE') {
        if (!this.segments)
          throw new Error('Recording merge worker unavailable');
        if (
          await this.segments.merge(
            recording,
            job,
            leaseToken,
            controller.signal,
          )
        )
          await this.publish(recording.id);
      } else if (job.kind === 'CLEANUP') {
        if (recording.status === 'COMPLETED' || recording.status === 'DELETED')
          await this.cleanupSegments(recording);
      } else if (job.kind === 'NOTIFY') await this.notify(recording);
      controller.signal.throwIfAborted();
      await this.prisma.meetingRecordingJob.updateMany({
        where: { id: job.id, leaseToken },
        data: {
          state: 'DONE',
          leaseUntil: null,
          leaseToken: null,
          uploadState: Prisma.DbNull,
        },
      });
    } catch (error) {
      const retry =
        error instanceof RecordingJobPending ||
        job.kind === 'CLEANUP' ||
        job.kind === 'DELETE' ||
        job.kind === 'STOP' ||
        job.kind === 'NOTIFY' ||
        job.attempts < RECORDING_JOB_MAX_ATTEMPTS;
      this.logger.warn({
        event: 'recording_job_failed',
        recordingId: job.recordingId,
        jobId: job.id,
        stage: job.kind,
        attempt: job.attempts,
        retry,
        code:
          error instanceof RecordingJobPending
            ? 'DEPENDENCY_PENDING'
            : 'RECORDING_JOB_FAILED',
      });
      const retried = await this.prisma.meetingRecordingJob.updateMany({
        where: { id: job.id, leaseToken },
        data: {
          state: retry ? 'PENDING' : 'FAILED',
          leaseUntil: null,
          leaseToken: null,
          ...(error instanceof RecordingJobPending
            ? { attempts: { decrement: 1 } }
            : {}),
          nextAttemptAt: new Date(
            Date.now() +
              Math.min(60_000, 5000 * 2 ** Math.min(job.attempts, 4)),
          ),
        },
      });
      if (retried.count && !retry && job.kind === 'START') {
        const current = await this.prisma.meetingRecording.findUniqueOrThrow({
          where: { id: job.recordingId },
        });
        if (current.status !== 'STARTING' && current.status !== 'PROCESSING')
          return;
        if (current.failureCode === 'MERGE_PENDING') return;
        if (current.segmentIndex > 0 && !current.livekitEgressId) {
          const latest =
            await this.prisma.meetingRecordingJob.findUniqueOrThrow({
              where: { id: job.id },
            });
          if (!latest.dispatchedAt) {
            await this.finishUndispatchedResume(current);

            return;
          }
        }
      }
      if (retried.count && !retry)
        await this.fail(
          job.recordingId,
          job.kind === 'RECOVER'
            ? 'UPLOAD_RECOVERY_FAILED'
            : job.kind === 'MERGE'
              ? 'RECORDING_MERGE_FAILED'
              : 'START_UNCONFIRMED',
        );
    } finally {
      clearInterval(heartbeat);
      this.abortControllers.delete(controller);
    }
  }

  private startExpired(
    recording: MeetingRecording,
    dispatchedAt?: Date | null,
  ) {
    const since = dispatchedAt ?? recording.updatedAt ?? recording.requestedAt;

    return Date.now() - since.getTime() > START_CONFIRMATION_TIMEOUT_MS;
  }

  private async expireStart(
    recording: MeetingRecording,
    dispatchedAt?: Date | null,
  ) {
    if (
      !dispatchedAt &&
      recording.segmentIndex > 0 &&
      !recording.livekitEgressId
    )
      return this.finishUndispatchedResume(recording);
    await this.fail(
      recording.id,
      dispatchedAt ? 'START_UNCONFIRMED' : 'RECORDING_UNAVAILABLE',
      {
        status: recording.status,
        version: recording.version,
      },
    );
  }

  private async startJob(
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
    // A new job cannot have started an Egress until its dispatch checkpoint is durable.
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
      else await this.fail(recording.id, 'START_CANCELLED');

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
        else await this.fail(recording.id, 'RECORDING_CAPTURE_LOST');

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
    await this.applyEgress(
      await this.liveKit.startRecording(
        recording.meeting.roomName,
        (recording.segmentKey ?? recording.s3Key)!,
        recording.layout,
      ),
    );
  }

  private async finishUndispatchedResume(recording: MeetingRecording) {
    const changed = await this.prisma.$transaction(async (tx) => {
      // Serialize cancellation with the START dispatch checkpoint.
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
      await this.publish(recording.id);
    }
  }

  private async stopJob(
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
        const cancelled = await tx.meetingRecordingJob.updateMany({
          where: { recordingId: recording.id, kind: 'START', state: 'WAITING' },
          data: { state: 'DONE' },
        });
        if (!cancelled.count) return;
        await tx.meetingRecording.update({
          where: { id: recording.id },
          data: {
            status: 'FAILED',
            failureCode: 'START_CANCELLED',
            stoppedAt: new Date(),
            version: { increment: 1 },
          },
        });
      });
      await this.publish(recording.id);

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
        // Stopping before the first capture keeps the original startup deadline.
        const confirmationStartedAt =
          start?.dispatchedAt ?? recording.requestedAt;
        const startupExpired =
          Date.now() - confirmationStartedAt.getTime() >
          START_CONFIRMATION_TIMEOUT_MS;
        if (
          startupExpired &&
          (await this.fail(recording.id, 'START_UNCONFIRMED', {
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

  private async recover(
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
              ? (state as unknown as Prisma.InputJsonValue)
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
        await this.publish(recording.id);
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
      await this.publish(recording.id);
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

  private async cleanupSegments(recording: MeetingRecording) {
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

  private async fail(
    id: string,
    code: string,
    expected?: Prisma.MeetingRecordingWhereInput,
  ) {
    const changed = await this.prisma.meetingRecording.updateMany({
      where: {
        status: { in: ACTIVE_RECORDING_STATUSES },
        ...expected,
        id,
      },
      data: {
        status: MeetingRecordingStatus.FAILED,
        failureCode: code,
        version: { increment: 1 },
      },
    });
    if (changed.count) {
      await this.prisma.meetingRecordingJob.upsert({
        where: { recordingId_kind: { recordingId: id, kind: 'STOP' } },
        create: { recordingId: id, kind: 'STOP' },
        update: { state: 'PENDING', nextAttemptAt: new Date() },
      });
      await this.publish(id);
    }

    return Boolean(changed.count);
  }

  private async publish(id: string) {
    const recording = await this.prisma.meetingRecording.findUniqueOrThrow({
      where: { id },
      include: { permissions: true },
    });
    this.realtime.emitMeetingEvent(
      recording.meetingId,
      MeetingEvent.RECORDING_UPDATED,
      {
        meetingId: recording.meetingId,
        recordingId: id,
        status: recording.status,
        startedAt: recording.startedAt,
        stoppedAt: recording.stoppedAt,
        version: recording.version,
      },
    );
    if (recording.status === 'COMPLETED' || recording.status === 'FAILED') {
      const event =
        recording.status === 'COMPLETED'
          ? MeetingEvent.RECORDING_READY
          : MeetingEvent.RECORDING_FAILED;
      for (const userId of new Set([
        recording.ownerId,
        ...recording.permissions.map((p) => p.userId),
      ]))
        this.realtime.emitUserEvent(userId, event, {
          recordingId: id,
        });
      await this.prisma.meetingRecordingJob.upsert({
        where: { recordingId_kind: { recordingId: id, kind: 'NOTIFY' } },
        create: { recordingId: id, kind: 'NOTIFY' },
        update: {},
      });
    }
  }

  private async notify(recording: MeetingRecording) {
    if (recording.status !== 'COMPLETED' && recording.status !== 'FAILED')
      return;
    const permissions = await this.prisma.meetingRecordingPermission.findMany({
      where: { recordingId: recording.id },
      select: { userId: true },
    });
    for (const recipientId of new Set([
      recording.ownerId,
      ...permissions.map((p) => p.userId),
    ])) {
      await lastValueFrom(
        this.kafka
          .emit('notification-topic', {
            key: recipientId,
            value: {
              recipientId,
              senderId: recording.ownerId,
              senderName: 'Meeting recordings',
              type: 'MEETING_UPDATED',
              title:
                recording.status === 'COMPLETED'
                  ? 'Recording ready'
                  : 'Recording failed',
              content: `${recording.title}: ${recording.status === 'COMPLETED' ? 'ready to watch' : 'could not be completed'}.`,
              link: `/meetings?tab=recordings`,
              metadata: {
                meetingId: recording.meetingId,
                recordingId: recording.id,
                eventId: `recording:${recording.id}:${recording.status}`,
                recordingStatus: recording.status,
              },
            },
          })
          .pipe(timeout(10_000)),
      );
    }
  }
}
