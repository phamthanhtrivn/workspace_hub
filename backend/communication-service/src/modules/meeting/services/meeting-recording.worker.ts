import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ClientKafka } from '@nestjs/microservices';
import { MeetingRecording, MeetingRecordingJob, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { EgressInfo } from 'livekit-server-sdk';
import { LiveKitService } from '../../../infrastructure/livekit/livekit.service';
import { S3Service } from '../../../infrastructure/s3/s3.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  ACTIVE_RECORDING_STATUSES,
  CLIENT_RECORDING_FAILURE_CODES,
  CLIENT_RECORDING_LAYOUT,
  enqueueRecordingStop,
} from '../utils/meeting-recording.utils';
import { queueCancelReason } from '../utils/recording-capacity';
import { recordingWorkerEvents } from '../utils/recording-worker-events';
import { MeetingRealtimeService } from './meeting-realtime.service';
import { MeetingRecordingMediaService } from './meeting-recording-media.service';
import {
  extractJobProgressAtMs,
  MeetingRecordingSegmentsService,
  RecordingJobPending,
} from './meeting-recording-segments.service';
import { MeetingRecordingService } from './meeting-recording.service';
import { MeetingRecordingEgressHandler } from './recording-worker/recording-worker.egress';
import { MeetingRecordingNotifier } from './recording-worker/recording-worker.notifier';
import { MeetingRecordingStorageHandler } from './recording-worker/recording-worker.storage';

const RECORDING_JOB_MAX_ATTEMPTS = 12;
const MERGE_PROGRESS_TIMEOUT_MS = 30 * 60_000;
const CLIENT_UPLOAD_STALE_MS = 30 * 60_000;
const CLIENT_UPLOAD_POST_MEETING_GRACE_MS = 5 * 60_000;
const RECONCILE_PAGE_SIZE = 50;

@Injectable()
export class MeetingRecordingWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MeetingRecordingWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private readonly lanes = new Set<string>();
  private readonly abortControllers = new Set<AbortController>();
  private nextReconcileAt = 0;
  private reconcileCursor?: string;
  private nextAutoAt = 0;
  private autoCursor: string | undefined;
  private stopping = false;
  private readonly pendingWake = new Set<string>();
  private readonly notifier: MeetingRecordingNotifier;
  private readonly storageHandler: MeetingRecordingStorageHandler;
  private readonly egressHandler: MeetingRecordingEgressHandler;

  private readonly wake = () => {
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
  ) {
    this.notifier = new MeetingRecordingNotifier(prisma, realtime, kafka);
    this.storageHandler = new MeetingRecordingStorageHandler(
      prisma,
      s3,
      this.notifier,
      segments,
      media,
    );
    this.egressHandler = new MeetingRecordingEgressHandler(
      prisma,
      liveKit,
      s3,
      this.notifier,
      this.logger,
      segments,
    );
  }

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
      tasks.push(this.runLane('maintenance', ['DELETE', 'NOTIFY'], 2));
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
      tasks.push(this.runLane('upload', ['RECOVER', 'MERGE', 'CLEANUP'], 2));
    await Promise.allSettled(tasks);
  }

  async applyEgress(info: EgressInfo) {
    return this.egressHandler.applyEgress(info);
  }

  async startJob(
    recording: MeetingRecording & {
      meeting: { status: string; roomName: string };
    },
    job: MeetingRecordingJob,
    leaseToken: string,
  ) {
    return this.egressHandler.startJob(recording, job, leaseToken);
  }

  async stopJob(
    recording: MeetingRecording & { meeting: { roomName: string } },
  ) {
    return this.egressHandler.stopJob(recording);
  }

  async requestMeetingStop(meetingId: string) {
    const recordings = await this.prisma.meetingRecording.findMany({
      where: { meetingId, status: { in: ACTIVE_RECORDING_STATUSES } },
    });
    for (const recording of recordings) {
      if (recording.layout === CLIENT_RECORDING_LAYOUT) continue;
      await this.queueStop(recording);
    }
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

  private async runLane(name: string, kinds: string[], concurrency: number) {
    if (this.lanes.has(name) || this.stopping) return;
    this.lanes.add(name);
    try {
      if (kinds.includes('START') && this.recordings) {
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

  private async reconcileMerge(recording: MeetingRecording) {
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
      await this.notifier.fail(recording.id, 'RECORDING_MERGE_FAILED');

    const cutoffMs = Date.now() - MERGE_PROGRESS_TIMEOUT_MS;
    const progressAtMs = extractJobProgressAtMs(job.uploadState, job.updatedAt);
    if (job.state === 'RUNNING' && progressAtMs < cutoffMs) {
      await this.prisma.meetingRecordingJob.updateMany({
        where: {
          id: job.id,
          state: 'RUNNING',
          leaseToken: job.leaseToken,
        },
        data: {
          state: 'FAILED',
          leaseToken: null,
          leaseUntil: null,
        },
      });
      await this.notifier.fail(recording.id, 'PROCESSING_TIMEOUT', {
        version: recording.version,
      });
    }
  }

  async reconcile() {
    const hadCursor = Boolean(this.reconcileCursor);
    const recordings = await this.prisma.meetingRecording.findMany({
      where: {
        status: { in: ACTIVE_RECORDING_STATUSES },
        id: this.reconcileCursor ? { gt: this.reconcileCursor } : undefined,
        NOT: { status: 'PAUSED', meeting: { status: 'LIVE' } },
      },
      include: {
        meeting: true,
        jobs: {
          where: { kind: 'START', state: 'WAITING' },
          select: { id: true, updatedAt: true },
        },
      },
      orderBy: { id: 'asc' },
      take: RECONCILE_PAGE_SIZE,
    });
    this.reconcileCursor =
      recordings.length === RECONCILE_PAGE_SIZE
        ? recordings[RECONCILE_PAGE_SIZE - 1].id
        : undefined;
    if (this.reconcileCursor || (hadCursor && !recordings.length))
      this.nextReconcileAt = Date.now() + 5000;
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
        if (recording.layout === CLIENT_RECORDING_LAYOUT) {
          const nowMs = Date.now();
          const lastActivityMs = recording.updatedAt.getTime();
          const staleLive = nowMs - lastActivityMs > CLIENT_UPLOAD_STALE_MS;
          const postMeetingAnchorMs = Math.max(
            (recording.meeting.endedAt ?? recording.updatedAt).getTime(),
            lastActivityMs,
          );
          const expiredAfterMeeting =
            recording.meeting.status !== 'LIVE' &&
            nowMs - postMeetingAnchorMs > CLIENT_UPLOAD_POST_MEETING_GRACE_MS;
          if (staleLive || expiredAfterMeeting) {
            if (recording.uploadId && recording.s3Key) {
              await this.s3
                .abortRecordingMultipartUpload(
                  recording.s3Key,
                  recording.uploadId,
                )
                .catch(() => undefined);
            }
            const failed = await this.notifier.fail(
              recording.id,
              CLIENT_RECORDING_FAILURE_CODES.UPLOAD_ABORTED,
              { status: recording.status, version: recording.version },
            );
            if (failed) {
              await this.prisma.meetingRecording
                .updateMany({
                  where: { id: recording.id, uploadId: { not: null } },
                  data: { uploadId: null },
                })
                .catch(() => undefined);
            }
          }
          continue;
        }
        if (
          recording.meeting.status !== 'LIVE' &&
          !recording.stopRequestedAt &&
          recording.failureCode !== 'MERGE_PENDING'
        ) {
          await this.queueStop(recording);
          continue;
        }
        if (recording.failureCode === 'UPLOAD_RECOVERY_PENDING') {
          await this.egressHandler.ensureRecovery(recording.id);
          continue;
        }
        if (recording.failureCode === 'WAITING_FOR_CAPACITY') {
          const waiting = recording.jobs?.[0];
          if (
            waiting &&
            !recording.stopRequestedAt &&
            (await queueCancelReason(this.prisma, {
              recording,
              updatedAt: waiting.updatedAt,
            }))
          ) {
            await this.queueStop(recording);
            if (recording.segmentIndex === 0) {
              await this.egressHandler.stopJob({
                ...recording,
                status: 'PROCESSING',
                stopRequestedAt: new Date(),
              });
            }
          }
          continue;
        }
        if (recording.failureCode === 'MERGE_PENDING') {
          await this.reconcileMerge(recording);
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
            await this.notifier.fail(recording.id, 'EGRESS_NOT_FOUND', {
              status: recording.status,
              version: recording.version,
            });
        }
        if (recording.stopRequestedAt && !recording.stoppedAt) {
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
          if (this.egressHandler.startExpired(recording, start?.dispatchedAt))
            await this.egressHandler.expireStart(
              recording,
              start?.dispatchedAt,
            );
        }
        if (
          (recording.status === 'PROCESSING' ||
            recording.status === 'PAUSING') &&
          Date.now() -
            (
              recording.stopRequestedAt ??
              recording.pauseRequestedAt ??
              recording.stoppedAt ??
              recording.requestedAt
            ).getTime() >
            30 * 60_000
        )
          await this.notifier.fail(recording.id, 'PROCESSING_TIMEOUT', {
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

  async runJob(job: MeetingRecordingJob) {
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
      job = await this.prisma.meetingRecordingJob.findUniqueOrThrow({
        where: { id: job.id },
      });
      const recording = await this.prisma.meetingRecording.findUniqueOrThrow({
        where: { id: job.recordingId },
        include: { meeting: true },
      });
      if (job.kind === 'START')
        await this.egressHandler.startJob(recording, job, leaseToken);
      else if (job.kind === 'STOP') await this.egressHandler.stopJob(recording);
      else if (job.kind === 'DELETE')
        await this.storageHandler.deleteRecording(recording);
      else if (job.kind === 'RECOVER')
        await this.storageHandler.recover(
          recording,
          job,
          leaseToken,
          controller.signal,
        );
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
          await this.notifier.publish(recording.id);
      } else if (job.kind === 'CLEANUP')
        await this.storageHandler.cleanup(recording);
      else if (job.kind === 'NOTIFY') await this.notifier.notify(recording);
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
            await this.egressHandler.finishUndispatchedResume(current);

            return;
          }
        }
      }
      if (retried.count && !retry)
        await this.notifier.fail(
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
}
