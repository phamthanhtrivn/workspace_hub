import { Injectable } from '@nestjs/common';
import { ParticipantInfo_Kind } from '@livekit/protocol';
import { createHash, randomUUID } from 'crypto';
import { MeetingRecordingStatus, MeetingRole, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { LiveKitService } from '../../../infrastructure/livekit/livekit.service';
import { S3Service } from '../../../infrastructure/s3/s3.service';
import { MeetingPolicyService } from './meeting-policy.service';
import { MeetingRealtimeService } from './meeting-realtime.service';
import { MeetingEvent } from '../../socket/meeting/meeting-socket.events';
import {
  AbortClientRecordingDto,
  ClientRecordingPartUrlDto,
  CompleteClientRecordingDto,
  InitClientRecordingDto,
  ListRecordingsDto,
  StartMeetingRecordingDto,
  RecordingSettingsDto,
  RecordingStatusQueryDto,
} from '../dto/meeting-recording.dto';
import {
  ACTIVE_RECORDING_STATUSES,
  CLIENT_RECORDING_FAILURE_CODES,
  CLIENT_RECORDING_LAYOUT,
  CLIENT_RECORDING_PART_SIZE_BYTES,
  enqueueRecordingStop,
  recordingSegmentKey,
  recordingCapabilities,
  recordingError,
} from '../utils/meeting-recording.utils';
import { MeetingRecordingMediaService } from './meeting-recording-media.service';
import { MeetingRecordingRequestsService } from './meeting-recording-requests.service';
import { recordingWorkerEvents } from '../utils/recording-worker-events';
import {
  shouldQueue,
  firstWaiting,
  queueCancelReason,
  queueStatus,
  availableSlots,
} from '../utils/recording-capacity';

import {
  recordingInclude,
  RecordingWithAccess,
  recordingListFilter,
  canDownloadRecording,
  presentRecording,
} from '../utils/recording-library';

type RecordingAccessGrant = {
  recordingId: string;
  grantedBy: string;
  canDownload: boolean;
};

const RECORDING_PERMISSION_BATCH_SIZE = 500;
const RECORDING_SHARE_TRANSACTION_TIMEOUT_MS = 15_000;

@Injectable()
export class MeetingRecordingService {
  private egressCheck?: Promise<void>;

  private checkEgress() {
    if (this.egressCheck) return this.egressCheck;
    const check = this.liveKit.listRecordings().then(
      () => {
        setTimeout(() => {
          if (this.egressCheck === check) this.egressCheck = undefined;
        }, 500).unref();
      },
      (error: unknown) => {
        if (this.egressCheck === check) this.egressCheck = undefined;
        throw error;
      },
    );
    this.egressCheck = check;

    return check;
  }
  constructor(
    private readonly prisma: PrismaService,
    private readonly liveKit: LiveKitService,
    private readonly s3: S3Service,
    private readonly policy: MeetingPolicyService,
    private readonly realtime: MeetingRealtimeService,
    private readonly media?: MeetingRecordingMediaService,
    private readonly requests?: MeetingRecordingRequestsService,
  ) {}

  async status(
    joinToken: string,
    userId: string,
    query?: RecordingStatusQueryDto,
  ) {
    const { meeting, participant } =
      await this.policy.assertJoinedMeetingParticipant({ joinToken, userId });
    const activeRecordings =
      typeof this.prisma.meetingRecording.findMany === 'function'
        ? await this.prisma.meetingRecording.findMany({
            where: {
              meetingId: meeting.id,
              status: { in: ACTIVE_RECORDING_STATUSES },
            },
            orderBy: { requestedAt: 'asc' },
          })
        : await this.prisma.meetingRecording
            .findFirst({
              where: {
                meetingId: meeting.id,
                status: { in: ACTIVE_RECORDING_STATUSES },
              },
            })
            .then((row) => (row ? [row] : []));
    const ownRecording =
      activeRecordings.find((item) => item.startedBy === userId) ?? null;
    const recording =
      activeRecordings.find(
        (item) => item.status === MeetingRecordingStatus.RECORDING,
      ) ??
      ownRecording ??
      activeRecordings[0] ??
      null;
    const [readiness, requests, queue, captureSubscribers] = await Promise.all([
      this.liveKit.recordingReadiness(),
      this.requests?.snapshot(meeting, participant, {
        page: query?.requestsPage,
        limit: query?.requestsLimit,
      }),
      recording?.failureCode === 'WAITING_FOR_CAPACITY' &&
      recording.status === 'STARTING'
        ? queueStatus(this.prisma, recording.id)
        : null,
      recording?.startedBy === userId &&
      recording.layout.startsWith('app:') &&
      ['STARTING', 'RECORDING'].includes(recording.status) &&
      recording.failureCode !== 'WAITING_FOR_CAPACITY'
        ? this.liveKit
            .createRoomServiceClient()
            .listParticipants(meeting.roomName)
            .then((participants) =>
              participants
                .filter(
                  (p) =>
                    p.permission?.hidden ||
                    p.kind === ParticipantInfo_Kind.EGRESS,
                )
                .map((p) => ({
                  identity: p.identity,
                  recorder: p.kind === ParticipantInfo_Kind.EGRESS,
                })),
            )
            .catch(() => null)
        : [],
    ]);
    const recordingMode =
      process.env.MEETING_RECORDING_MODE === 'egress' ? 'egress' : 'client';
    const available = readiness.ready;
    const clientRecordingAvailable =
      this.s3.isRecordingBucketConfigured?.() ?? true;
    const capabilities = recordingCapabilities(participant, recording, userId);
    const clientCapabilities = recordingCapabilities(
      participant,
      ownRecording,
      userId,
    );
    const formatActiveRecording = (
      item: (typeof activeRecordings)[number] | null,
    ) =>
      item
        ? {
            id: item.id,
            startedBy: item.startedBy,
            status: item.status,
            startedAt: item.startedAt,
            stoppedAt: item.stoppedAt,
            stopRequestedAt: item.stopRequestedAt,
            failureCode: item.failureCode,
            version: item.version,
            layout: item.layout,
            recordedSeconds: item.durationSeconds ?? 0,
            segmentStartedAt: item.segmentStartedAt,
            isClientUpload: Boolean(
              item.uploadId || item.layout === CLIENT_RECORDING_LAYOUT,
            ),
          }
        : null;

    return {
      ...requests,
      queuePosition: queue?.position ?? null,
      queueExpiresAt: queue?.expiresAt ?? null,
      meetingId: meeting.id,
      ownerId: meeting.createdBy,
      recordingMode,
      clientRecordingAvailable,
      activeRecordersCount: activeRecordings.length,
      captureSubscribers,
      settings: {
        autoRecord: meeting.autoRecord,
        layout: meeting.recordingLayout,
      },
      pauseAvailable: Boolean(this.media?.isAvailable()),
      customLayoutsAvailable: Boolean(
        process.env.LIVEKIT_RECORDING_TEMPLATE_URL,
      ),
      recordingAvailable: available,
      unavailableReason: readiness.reason,
      unavailableCode: readiness.code,
      recording: formatActiveRecording(recording),
      myRecording: formatActiveRecording(ownRecording),
      capabilities: {
        ...capabilities,
        canStart: available && capabilities.canStart,
        canPause: Boolean(
          capabilities.canStop &&
          recording?.status === 'RECORDING' &&
          recording.segmentKey &&
          this.media?.isAvailable(),
        ),
        canResume: Boolean(
          capabilities.canStop &&
          recording?.status === 'PAUSED' &&
          this.media?.isAvailable(),
        ),
        canStartClient: clientRecordingAvailable && clientCapabilities.canStart,
        canStopClient: Boolean(
          ownRecording &&
          (ownRecording.uploadId ||
            ownRecording.layout === CLIENT_RECORDING_LAYOUT) &&
          !ownRecording.stopRequestedAt &&
          clientCapabilities.canStop,
        ),
      },
    };
  }

  async initClientRecording(
    joinToken: string,
    userId: string,
    dto: InitClientRecordingDto,
  ) {
    const { meeting, participant: actor } =
      await this.policy.assertJoinedMeetingParticipant({ joinToken, userId });
    if (!recordingCapabilities(actor).canStart)
      recordingError(
        403,
        'RECORDING_FORBIDDEN',
        'You cannot record this meeting',
      );
    if (meeting.status !== 'LIVE')
      recordingError(409, 'MEETING_NOT_LIVE', 'Meeting is not live');
    if (!(this.s3.isRecordingBucketConfigured?.() ?? true))
      recordingError(
        503,
        'RECORDING_UNAVAILABLE',
        'Recording storage is not configured',
      );

    const existingActive = await this.prisma.meetingRecording.findFirst({
      where: {
        meetingId: meeting.id,
        startedBy: userId,
        status: { in: ACTIVE_RECORDING_STATUSES },
      },
      select: { id: true },
    });
    if (existingActive)
      recordingError(
        409,
        'RECORDING_ALREADY_ACTIVE',
        'You already have an active recording in this meeting',
      );

    const isWebm = dto.mimeType.toLowerCase().startsWith('video/webm');
    const storedMimeType = isWebm ? 'video/webm' : 'video/mp4';
    const ext = isWebm ? 'webm' : 'mp4';
    const id = randomUUID();
    const s3Key = `recordings/${meeting.id}/${id}.${ext}`;
    const fileName = `${id}.${ext}`;

    const { uploadId } = await this.s3.createRecordingMultipartUpload(
      s3Key,
      storedMimeType,
    );

    const now = new Date();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM meetings WHERE id = ${meeting.id}::uuid FOR UPDATE`;
        const current = await tx.meeting.findUniqueOrThrow({
          where: { id: meeting.id },
        });
        const participant = await tx.meetingParticipant.findUnique({
          where: { meetingId_userId: { meetingId: meeting.id, userId } },
        });
        if (current.status !== 'LIVE')
          recordingError(409, 'MEETING_NOT_LIVE', 'Meeting is not live');
        if (!recordingCapabilities(participant ?? undefined).canStart)
          recordingError(
            403,
            'RECORDING_FORBIDDEN',
            'You cannot record this meeting',
          );
        const active = await tx.meetingRecording.findFirst({
          where: {
            meetingId: meeting.id,
            startedBy: userId,
            status: { in: ACTIVE_RECORDING_STATUSES },
          },
        });
        if (active)
          recordingError(
            409,
            'RECORDING_ALREADY_ACTIVE',
            'You already have an active recording in this meeting',
          );
        await tx.meetingRecording.create({
          data: {
            id,
            meetingId: meeting.id,
            ownerId: userId,
            startedBy: userId,
            status: MeetingRecordingStatus.RECORDING,
            startedAt: now,
            segmentStartedAt: now,
            title: `${current.title} — recording`,
            layout: CLIENT_RECORDING_LAYOUT,
            controlRequestedBy: userId,
            durationSeconds: 0,
            s3Key,
            fileName,
            mimeType: storedMimeType,
            uploadId,
          },
        });
      });
    } catch (error) {
      await this.s3
        .abortRecordingMultipartUpload(s3Key, uploadId)
        .catch(() => undefined);
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        recordingError(
          409,
          'RECORDING_ALREADY_ACTIVE',
          'You already have an active recording in this meeting',
        );
      }
      throw error;
    }

    this.realtime.emitMeetingEvent(meeting.id, MeetingEvent.RECORDING_UPDATED, {
      meetingId: meeting.id,
      recordingId: id,
      status: MeetingRecordingStatus.RECORDING,
      startedBy: userId,
      version: 0,
    });

    return {
      recordingId: id,
      uploadId,
      s3Key,
      partSizeBytes: CLIENT_RECORDING_PART_SIZE_BYTES,
    };
  }

  private async loadOwnedClientRecording(
    joinToken: string,
    userId: string,
    recordingId: string,
    actionLabel: string,
  ) {
    const meeting = await this.prisma.meeting.findUnique({
      where: { joinToken },
    });
    if (!meeting) recordingError(404, 'MEETING_NOT_FOUND', 'Meeting not found');

    const recording = await this.prisma.meetingRecording.findUnique({
      where: { id: recordingId },
    });
    if (!recording || recording.meetingId !== meeting.id)
      recordingError(404, 'RECORDING_NOT_FOUND', 'Recording not found');

    if (recording.startedBy !== userId)
      recordingError(
        403,
        'RECORDING_FORBIDDEN',
        `You cannot ${actionLabel} this recording`,
      );

    return { meeting, recording };
  }

  private async markClientRecordingFailed(
    meetingId: string,
    recordingId: string,
    ownerId: string,
    failureCode: string,
  ) {
    await this.prisma.meetingRecording.updateMany({
      where: { id: recordingId, status: { in: ACTIVE_RECORDING_STATUSES } },
      data: {
        status: MeetingRecordingStatus.FAILED,
        failureCode,
        uploadId: null,
        stoppedAt: new Date(),
        version: { increment: 1 },
      },
    });
    this.realtime.emitMeetingEvent(meetingId, MeetingEvent.RECORDING_UPDATED, {
      meetingId,
      recordingId,
      status: MeetingRecordingStatus.FAILED,
    });
    this.realtime.emitUserEvent(ownerId, MeetingEvent.RECORDING_FAILED, {
      recordingId,
    });
  }

  async getClientPartUploadUrl(
    joinToken: string,
    userId: string,
    recordingId: string,
    dto: ClientRecordingPartUrlDto,
  ) {
    await this.policy.assertJoinedMeetingParticipant({
      joinToken,
      userId,
    });
    const { recording } = await this.loadOwnedClientRecording(
      joinToken,
      userId,
      recordingId,
      'upload parts for',
    );
    if (
      !recording.uploadId ||
      !recording.s3Key ||
      !ACTIVE_RECORDING_STATUSES.includes(recording.status)
    )
      recordingError(
        409,
        'RECORDING_STATE_CONFLICT',
        'Recording upload is no longer active',
      );

    await this.prisma.meetingRecording.updateMany({
      where: {
        id: recordingId,
        status: { in: ACTIVE_RECORDING_STATUSES },
      },
      data: { updatedAt: new Date() },
    });

    const signed = await this.s3.generateRecordingPartUploadUrl(
      recording.s3Key,
      recording.uploadId,
      dto.partNumber,
    );

    return { ...signed, partNumber: dto.partNumber };
  }

  async completeClientRecording(
    joinToken: string,
    userId: string,
    recordingId: string,
    dto: CompleteClientRecordingDto,
  ) {
    const { meeting, recording } = await this.loadOwnedClientRecording(
      joinToken,
      userId,
      recordingId,
      'complete',
    );
    if (recording.status === MeetingRecordingStatus.COMPLETED) {
      return {
        id: recording.id,
        status: recording.status,
        sizeBytes: recording.sizeBytes?.toString() ?? '0',
        durationSeconds: recording.durationSeconds ?? 1,
      };
    }
    if (
      !recording.uploadId ||
      !recording.s3Key ||
      !ACTIVE_RECORDING_STATUSES.includes(recording.status)
    )
      recordingError(
        409,
        'RECORDING_STATE_CONFLICT',
        'Recording upload is not active',
      );

    let sizeBytes: bigint;
    try {
      const completed = await this.s3.completeRecordingMultipartUpload(
        recording.s3Key,
        recording.uploadId,
        dto.parts,
      );
      sizeBytes = completed.sizeBytes;
    } catch (error) {
      await this.s3
        .abortRecordingMultipartUpload(recording.s3Key, recording.uploadId)
        .catch(() => undefined);
      await this.markClientRecordingFailed(
        meeting.id,
        recording.id,
        recording.ownerId,
        CLIENT_RECORDING_FAILURE_CODES.OUTPUT_INVALID,
      );
      throw error;
    }

    if (sizeBytes <= 0n) {
      await this.markClientRecordingFailed(
        meeting.id,
        recording.id,
        recording.ownerId,
        CLIENT_RECORDING_FAILURE_CODES.OUTPUT_INVALID,
      );
      recordingError(
        400,
        CLIENT_RECORDING_FAILURE_CODES.OUTPUT_INVALID,
        'Uploaded recording is empty',
      );
    }

    const now = new Date();
    const durationSeconds = Math.max(1, Math.round(dto.durationSeconds));
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.meetingRecording.update({
        where: { id: recording.id },
        data: {
          status: MeetingRecordingStatus.COMPLETED,
          sizeBytes,
          durationSeconds,
          stoppedAt: recording.stoppedAt ?? now,
          stopRequestedAt: recording.stopRequestedAt ?? now,
          completedAt: now,
          failureCode: null,
          uploadId: null,
          version: { increment: 1 },
        },
      });
      await tx.meetingRecordingJob.upsert({
        where: {
          recordingId_kind: { recordingId: recording.id, kind: 'NOTIFY' },
        },
        create: { recordingId: recording.id, kind: 'NOTIFY' },
        update: {},
      });

      return row;
    });
    recordingWorkerEvents.emit('wake');

    this.realtime.emitMeetingEvent(meeting.id, MeetingEvent.RECORDING_UPDATED, {
      meetingId: meeting.id,
      recordingId: recording.id,
      status: MeetingRecordingStatus.COMPLETED,
      startedAt: updated.startedAt,
      stoppedAt: updated.stoppedAt,
      version: updated.version,
    });
    this.realtime.emitUserEvent(
      recording.ownerId,
      MeetingEvent.RECORDING_READY,
      { recordingId: recording.id },
    );

    return {
      id: recording.id,
      status: MeetingRecordingStatus.COMPLETED,
      sizeBytes: sizeBytes.toString(),
      durationSeconds,
    };
  }

  async abortClientRecording(
    joinToken: string,
    userId: string,
    recordingId: string,
    dto?: AbortClientRecordingDto,
  ) {
    const { meeting, recording } = await this.loadOwnedClientRecording(
      joinToken,
      userId,
      recordingId,
      'abort',
    );
    if (
      recording.status === MeetingRecordingStatus.COMPLETED ||
      recording.status === MeetingRecordingStatus.FAILED ||
      recording.status === MeetingRecordingStatus.DELETED
    ) {
      return { id: recording.id, status: recording.status };
    }
    if (recording.uploadId && recording.s3Key) {
      await this.s3
        .abortRecordingMultipartUpload(recording.s3Key, recording.uploadId)
        .catch(() => undefined);
    }
    await this.markClientRecordingFailed(
      meeting.id,
      recording.id,
      recording.ownerId,
      dto?.reason?.trim() || CLIENT_RECORDING_FAILURE_CODES.UPLOAD_ABORTED,
    );

    return { id: recording.id, status: MeetingRecordingStatus.FAILED };
  }

  async setCapturePermission(
    joinToken: string,
    userId: string,
    enabled: boolean,
  ) {
    const { meeting, participant } =
      await this.policy.assertJoinedMeetingParticipant({ joinToken, userId });
    if (enabled && !recordingCapabilities(participant).canStart)
      recordingError(
        403,
        'RECORDING_FORBIDDEN',
        'You cannot record this meeting',
      );
    await this.liveKit.setRecordingCapturePermission(
      meeting.roomName,
      userId,
      enabled,
    );

    return { enabled };
  }

  async start(
    joinToken: string,
    userId: string,
    dto: StartMeetingRecordingDto,
    key?: string,
    automatic = false,
  ) {
    const { meeting, participant: actor } =
      await this.policy.assertJoinedMeetingParticipant({
        joinToken,
        userId,
      });
    const requestKey = this.requestKey(userId, meeting.id, 'START', key);
    const layout = dto.captureTrackSid
      ? `app:${dto.captureTrackSid}`
      : (dto.layout ?? 'speaker');
    if (layout === 'screen' && !process.env.LIVEKIT_RECORDING_TEMPLATE_URL)
      recordingError(
        503,
        'RECORDING_LAYOUT_UNAVAILABLE',
        'Screen-only recording is not configured',
      );
    const requestHash = createHash('sha256').update(layout).digest('hex');
    const existing = await this.prisma.meetingRecordingJob.findUnique({
      where: { requestKey },
    });
    if (existing) return this.replay(existing, userId, requestHash);
    if (!recordingCapabilities(actor).canStart)
      recordingError(
        403,
        'RECORDING_FORBIDDEN',
        'You cannot record this meeting',
      );
    if (dto.captureTrackSid) {
      const participant = await this.liveKit
        .createRoomServiceClient()
        .getParticipant(meeting.roomName, userId);
      if (
        !participant.tracks.some(
          (track) =>
            track.sid === dto.captureTrackSid &&
            track.name === 'meeting-tab-recording',
        )
      )
        recordingError(
          400,
          'RECORDING_CAPTURE_INVALID',
          'The meeting tab capture is no longer available. Start recording again.',
        );
    }
    const readiness = await this.liveKit.recordingReadiness();
    if (!readiness.ready)
      recordingError(503, readiness.code!, readiness.reason!);

    try {
      await this.checkEgress();
    } catch {
      recordingError(
        503,
        'RECORDING_UNAVAILABLE',
        'Recording service is unavailable. Please try again when it is connected.',
      );
    }
    const id = randomUUID();
    try {
      const replay = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM meetings WHERE id = ${meeting.id}::uuid FOR UPDATE`;
        const current = await tx.meeting.findUniqueOrThrow({
          where: { id: meeting.id },
        });
        const participant = await tx.meetingParticipant.findUnique({
          where: { meetingId_userId: { meetingId: meeting.id, userId } },
        });
        if (current.status !== 'LIVE')
          recordingError(409, 'MEETING_NOT_LIVE', 'Meeting is not live');
        if (!recordingCapabilities(participant ?? undefined).canStart)
          recordingError(
            403,
            'RECORDING_FORBIDDEN',
            'You cannot record this meeting',
          );
        // Another request with this key may have committed while we waited for the lock.
        const duplicate = await tx.meetingRecordingJob.findUnique({
          where: { requestKey },
        });
        if (duplicate) return duplicate;
        if (
          automatic &&
          (!current.autoRecord ||
            (await tx.meetingRecording.count({
              where: { meetingId: meeting.id },
            })) > 0)
        )
          recordingError(
            409,
            'AUTO_RECORDING_SKIPPED',
            'Automatic recording is disabled or has already run',
          );
        const active = await tx.meetingRecording.findFirst({
          where: {
            meetingId: meeting.id,
            status: { in: ACTIVE_RECORDING_STATUSES },
          },
        });
        if (active)
          recordingError(
            409,
            'RECORDING_ALREADY_ACTIVE',
            'A recording is already active or processing',
          );
        const queued = await shouldQueue(tx);
        const title = `${meeting.title} — recording`;
        await tx.meetingRecording.create({
          data: {
            id,
            meetingId: meeting.id,
            ownerId: meeting.createdBy,
            startedBy: userId,
            status: MeetingRecordingStatus.STARTING,
            failureCode: queued ? 'WAITING_FOR_CAPACITY' : null,
            title,
            layout,
            segmentKey: this.media?.isAvailable()
              ? recordingSegmentKey(meeting.id, id, 0)
              : null,
            controlRequestedBy: userId,
            durationSeconds: 0,
            s3Key: `recordings/${meeting.id}/${id}.mp4`,
            fileName: `${id}.mp4`,
            mimeType: 'video/mp4',
            jobs: {
              create: {
                kind: 'START',
                state: queued ? 'WAITING' : 'PENDING',
                requestKey,
                requestHash,
              },
            },
          },
        });
      });
      if (replay) return this.replay(replay, userId, requestHash);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const duplicate = await this.prisma.meetingRecordingJob.findUnique({
          where: { requestKey },
        });
        if (duplicate) return this.replay(duplicate, userId, requestHash);
        recordingError(
          409,
          'RECORDING_ALREADY_ACTIVE',
          'A recording is already active',
        );
      }
      throw error;
    }
    this.realtime.emitMeetingEvent(meeting.id, MeetingEvent.RECORDING_UPDATED, {
      meetingId: meeting.id,
      recordingId: id,
      status: 'STARTING',
      version: 0,
    });
    recordingWorkerEvents.emit('wake');

    return { id, status: MeetingRecordingStatus.STARTING };
  }

  async stop(
    joinToken: string,
    userId: string,
    recordingId: string,
    key?: string,
  ) {
    const { meeting } = await this.policy.assertJoinedMeetingParticipant({
      joinToken,
      userId,
    });
    const requestKey = this.requestKey(userId, meeting.id, 'STOP', key);

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM meetings WHERE id = ${meeting.id}::uuid FOR UPDATE`;
      const recording = await tx.meetingRecording.findUnique({
        where: { id: recordingId },
      });
      if (!recording || recording.meetingId !== meeting.id)
        recordingError(404, 'RECORDING_NOT_FOUND', 'Recording not found');
      const participant = await tx.meetingParticipant.findUnique({
        where: { meetingId_userId: { meetingId: meeting.id, userId } },
      });
      const caps = recordingCapabilities(
        participant ?? undefined,
        { ...recording, stopRequestedAt: null },
        userId,
      );
      if (!caps.canStop)
        recordingError(
          403,
          'RECORDING_FORBIDDEN',
          'You cannot stop this recording',
        );
      const duplicate = await tx.meetingRecordingJob.findUnique({
        where: { requestKey },
      });
      if (duplicate && duplicate.recordingId !== recordingId)
        recordingError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'This key was used for another recording',
        );
      if (
        !ACTIVE_RECORDING_STATUSES.includes(recording.status) ||
        recording.stopRequestedAt
      )
        return {
          id: recording.id,
          status: recording.status,
          changed: false,
        };
      if (recording.failureCode === 'MERGE_PENDING')
        return { id: recordingId, status: recording.status, changed: false };
      if (!(await enqueueRecordingStop(tx, recording, userId, requestKey)))
        recordingError(
          409,
          'RECORDING_STATE_CONFLICT',
          'Recording changed. Refresh and try again.',
        );

      return {
        id: recordingId,
        status: MeetingRecordingStatus.PROCESSING,
        changed: true,
      };
    });
    if (result.changed) {
      this.realtime.emitMeetingEvent(
        meeting.id,
        MeetingEvent.RECORDING_UPDATED,
        {
          meetingId: meeting.id,
          recordingId,
          status: result.status,
        },
      );
      recordingWorkerEvents.emit('wake');
    }

    return { id: result.id, status: result.status };
  }

  async configure(
    joinToken: string,
    userId: string,
    dto: RecordingSettingsDto,
  ) {
    const { meeting } = await this.policy.assertMeetingHost({
      joinToken,
      userId,
    });
    if (dto.layout === 'screen' && !process.env.LIVEKIT_RECORDING_TEMPLATE_URL)
      recordingError(
        503,
        'RECORDING_LAYOUT_UNAVAILABLE',
        'Screen-only recording is not configured',
      );
    const settings = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM meetings WHERE id = ${meeting.id}::uuid FOR UPDATE`;
      const current = await tx.meeting.findUniqueOrThrow({
        where: { id: meeting.id },
      });
      const actor = await tx.meetingParticipant.findUnique({
        where: { meetingId_userId: { meetingId: meeting.id, userId } },
      });
      if (
        actor?.status !== 'JOINED' ||
        actor.role !== 'HOST' ||
        current.hostId !== userId
      )
        recordingError(
          403,
          'RECORDING_FORBIDDEN',
          'Only the joined host can change recording settings',
        );
      if (current.status !== 'LIVE')
        recordingError(409, 'MEETING_NOT_LIVE', 'Meeting is not live');

      return tx.meeting.update({
        where: { id: meeting.id },
        data: {
          autoRecord: dto.autoRecord,
          recordingLayout: dto.layout,
        },
      });
    });
    this.realtime.emitMeetingEvent(meeting.id, MeetingEvent.RECORDING_UPDATED, {
      meetingId: meeting.id,
    });

    return {
      autoRecord: settings.autoRecord,
      layout: settings.recordingLayout,
    };
  }

  async pause(joinToken: string, userId: string, id: string, key?: string) {
    return this.transition(joinToken, userId, id, 'PAUSE', key);
  }

  async resume(joinToken: string, userId: string, id: string, key?: string) {
    return this.transition(joinToken, userId, id, 'RESUME', key);
  }

  private async transition(
    joinToken: string,
    userId: string,
    id: string,
    operation: 'PAUSE' | 'RESUME',
    key?: string,
  ) {
    const { meeting } = await this.policy.assertJoinedMeetingParticipant({
      joinToken,
      userId,
    });
    const requestKey = this.requestKey(userId, meeting.id, operation, key);
    const result = await this.prisma
      .$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM meetings WHERE id = ${meeting.id}::uuid FOR UPDATE`;
          const current = await tx.meeting.findUniqueOrThrow({
            where: { id: meeting.id },
          });
          const recording = await tx.meetingRecording.findUnique({
            where: { id },
          });
          if (!recording || recording.meetingId !== meeting.id)
            recordingError(404, 'RECORDING_NOT_FOUND', 'Recording not found');
          const actor = await tx.meetingParticipant.findUnique({
            where: { meetingId_userId: { meetingId: meeting.id, userId } },
          });
          if (
            !recordingCapabilities(actor ?? undefined, recording, userId)
              .canStop
          )
            recordingError(
              403,
              'RECORDING_FORBIDDEN',
              'You cannot control this recording',
            );
          if (current.status !== 'LIVE')
            recordingError(409, 'MEETING_NOT_LIVE', 'Meeting is not live');
          const previous = await tx.meetingRecordingJob.findUnique({
            where: { requestKey },
          });
          if (previous) {
            if (previous.recordingId !== id)
              recordingError(
                409,
                'IDEMPOTENCY_CONFLICT',
                'This key was used for another recording',
              );

            return { id, status: recording.status };
          }
          if (
            recording.layout === CLIENT_RECORDING_LAYOUT &&
            recording.uploadId
          ) {
            const expected = operation === 'PAUSE' ? 'RECORDING' : 'PAUSED';
            if (recording.status !== expected)
              recordingError(
                409,
                'RECORDING_STATE_CONFLICT',
                `Recording must be ${expected.toLowerCase()}`,
              );
            const now = new Date();
            const elapsedDelta =
              operation === 'PAUSE' && recording.segmentStartedAt
                ? Math.max(
                    0,
                    Math.floor(
                      (now.getTime() - recording.segmentStartedAt.getTime()) /
                        1000,
                    ),
                  )
                : 0;
            const nextStatus =
              operation === 'PAUSE'
                ? MeetingRecordingStatus.PAUSED
                : MeetingRecordingStatus.RECORDING;
            const changed = await tx.meetingRecording.updateMany({
              where: {
                id,
                version: recording.version,
                status: recording.status,
                stopRequestedAt: null,
              },
              data:
                operation === 'PAUSE'
                  ? {
                      status: nextStatus,
                      pauseRequestedAt: now,
                      segmentStartedAt: null,
                      durationSeconds:
                        (recording.durationSeconds ?? 0) + elapsedDelta,
                      version: { increment: 1 },
                    }
                  : {
                      status: nextStatus,
                      pauseRequestedAt: null,
                      segmentStartedAt: now,
                      version: { increment: 1 },
                    },
            });
            if (!changed.count)
              recordingError(
                409,
                'RECORDING_STATE_CONFLICT',
                'Recording changed. Refresh and try again.',
              );
            await tx.meetingRecordingJob.create({
              data: {
                recordingId: id,
                kind: `${operation}:${createHash('sha256').update(requestKey).digest('hex')}`,
                requestKey,
                state: 'DONE',
              },
            });

            return { id, status: nextStatus };
          }
          if (!this.media?.isAvailable() || !recording.segmentKey)
            recordingError(
              503,
              'RECORDING_PAUSE_UNAVAILABLE',
              'Pause/Resume is unavailable for this recording',
            );
          const expected = operation === 'PAUSE' ? 'RECORDING' : 'PAUSED';
          if (recording.status !== expected)
            recordingError(
              409,
              'RECORDING_STATE_CONFLICT',
              `Recording must be ${expected.toLowerCase()}`,
            );
          if (operation === 'RESUME') {
            if (!this.liveKit.isRecordingConfigured())
              recordingError(
                503,
                'RECORDING_UNAVAILABLE',
                'Recording service is unavailable',
              );
            if (recording.segmentIndex >= 99)
              recordingError(
                429,
                'RECORDING_SEGMENT_LIMIT',
                'Recording pause limit reached',
              );
            if (
              (recording.durationSeconds ?? 0) >=
              Number(process.env.MEETING_RECORDING_MAX_MINUTES || 120) * 60
            )
              recordingError(
                409,
                'RECORDING_DURATION_LIMIT',
                'Recording duration limit reached',
              );
          }
          const queued = operation === 'RESUME' && (await shouldQueue(tx));
          const status =
            operation === 'PAUSE'
              ? MeetingRecordingStatus.PAUSING
              : MeetingRecordingStatus.STARTING;
          const changed = await tx.meetingRecording.updateMany({
            where: {
              id,
              version: recording.version,
              status: recording.status,
              stopRequestedAt: null,
            },
            data:
              operation === 'PAUSE'
                ? {
                    status,
                    pauseRequestedAt: new Date(),
                    version: { increment: 1 },
                  }
                : {
                    status,
                    pauseRequestedAt: null,
                    livekitEgressId: null,
                    egressUpdatedAt: 0n,
                    segmentIndex: { increment: 1 },
                    segmentStartedAt: null,
                    segmentDurationSeconds: null,
                    stoppedAt: null,
                    controlRequestedBy: userId,
                    segmentKey: recordingSegmentKey(
                      meeting.id,
                      id,
                      recording.segmentIndex + 1,
                    ),
                    failureCode: queued ? 'WAITING_FOR_CAPACITY' : null,
                    version: { increment: 1 },
                  },
          });
          if (!changed.count)
            recordingError(
              409,
              'RECORDING_STATE_CONFLICT',
              'Recording changed. Refresh and try again.',
            );
          const kind = operation === 'PAUSE' ? 'STOP' : 'START';
          await tx.meetingRecordingJob.upsert({
            where: { recordingId_kind: { recordingId: id, kind } },
            create: {
              recordingId: id,
              kind,
              state: queued ? 'WAITING' : 'PENDING',
            },
            update: {
              state: queued ? 'WAITING' : 'PENDING',
              attempts: 0,
              nextAttemptAt: new Date(),
              leaseToken: null,
              leaseUntil: null,
              dispatchedAt: null,
            },
          });
          await tx.meetingRecordingJob.create({
            data: {
              recordingId: id,
              kind: `${operation}:${createHash('sha256').update(requestKey).digest('hex')}`,
              requestKey,
              state: 'DONE',
            },
          });

          return { id, status };
        },
        { timeout: 10000 },
      )
      .catch((error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          ['P2028', 'P2034'].includes(error.code)
        )
          recordingError(
            409,
            'RECORDING_STATE_CONFLICT',
            'Recording changed. Refresh and try again.',
          );
        throw error;
      });
    this.realtime.emitMeetingEvent(meeting.id, MeetingEvent.RECORDING_UPDATED, {
      meetingId: meeting.id,
      recordingId: id,
      status: result.status,
    });
    recordingWorkerEvents.emit('wake');

    return result;
  }

  async grantRecording(
    joinToken: string,
    userId: string,
    targetUserId: string,
    canRecord: boolean,
  ) {
    const { meeting } = await this.policy.assertMeetingHost({
      joinToken,
      userId,
    });
    const target = await this.policy.getJoinedTargetParticipant({
      meetingId: meeting.id,
      targetUserId,
    });
    if (target.role !== MeetingRole.PARTICIPANT)
      recordingError(
        400,
        'RECORDING_PERMISSION_INVALID',
        'Hosts and co-hosts already have recording permission',
      );
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM meetings WHERE id = ${meeting.id}::uuid FOR UPDATE`;
      const current = await tx.meeting.findUniqueOrThrow({
        where: { id: meeting.id },
      });
      const actor = await tx.meetingParticipant.findUnique({
        where: { meetingId_userId: { meetingId: meeting.id, userId } },
      });
      if (
        current.status !== 'LIVE' ||
        current.hostId !== userId ||
        actor?.status !== 'JOINED'
      )
        recordingError(
          403,
          'RECORDING_FORBIDDEN',
          'Only the joined host can grant recording',
        );
      const result = await tx.meetingParticipant.updateMany({
        where: { id: target.id, status: 'JOINED', role: 'PARTICIPANT' },
        data: { canRecord, recordGrantedBy: canRecord ? userId : null },
      });
      if (!result.count)
        recordingError(
          409,
          'PARTICIPANT_CHANGED',
          'Participant has left or changed role',
        );
      const clearedRequest = await tx.meetingParticipant.updateMany({
        where: { id: target.id, recordingRequestState: 'PENDING' },
        data: { recordingRequestState: canRecord ? 'APPROVED' : 'REJECTED' },
      });

      return {
        participant: await tx.meetingParticipant.findUniqueOrThrow({
          where: { id: target.id },
        }),
        clearedRequest: clearedRequest.count > 0,
      };
    });
    const payload = {
      meetingId: meeting.id,
      userId: targetUserId,
      canRecord: updated.participant.canRecord,
    };
    this.realtime.emitMeetingEvent(
      meeting.id,
      MeetingEvent.RECORDING_PERMISSION_UPDATED,
      payload,
    );
    if (updated.clearedRequest) {
      for (const recipientId of new Set([userId, targetUserId])) {
        this.realtime.emitUserEvent(
          recipientId,
          MeetingEvent.RECORDING_REQUEST_UPDATED,
          { meetingId: meeting.id },
        );
      }
    }

    return payload;
  }

  async list(userId: string, query: ListRecordingsDto, joinToken?: string) {
    let meetingId = query.meetingId;
    if (joinToken) {
      const meeting = await this.prisma.meeting.findUnique({
        where: { joinToken },
        select: { id: true },
      });
      if (!meeting)
        recordingError(404, 'MEETING_NOT_FOUND', 'Meeting not found');
      meetingId = meeting.id;
    }
    const where = recordingListFilter(userId, query, meetingId);
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const [total, recordings] = await this.prisma.$transaction([
      this.prisma.meetingRecording.count({ where }),
      this.prisma.meetingRecording.findMany({
        where,
        include: {
          ...recordingInclude,
          permissions: { ...recordingInclude.permissions, where: { userId } },
        },
        orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      items: recordings.map((recording) => presentRecording(recording, userId)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async detail(id: string, userId: string) {
    return presentRecording(await this.assertAccess(id, userId), userId);
  }

  async url(id: string, userId: string, download: boolean) {
    const recording = await this.assertAccess(id, userId);
    if (download && !canDownloadRecording(recording, userId))
      recordingError(403, 'RECORDING_FORBIDDEN', 'Downloading is not allowed');
    if (recording.status !== 'COMPLETED' || !recording.s3Key)
      recordingError(409, 'RECORDING_NOT_READY', 'Recording is not ready');
    const signed = await this.s3.generateRecordingUrl(
      recording.s3Key,
      download,
      { mimeType: recording.mimeType, fileName: recording.fileName },
    );
    const current = await this.assertAccess(id, userId);
    if (download && !canDownloadRecording(current, userId))
      recordingError(403, 'RECORDING_FORBIDDEN', 'Downloading is not allowed');

    return signed;
  }

  async summarySource(id: string, userId: string) {
    const recording = await this.assertOwner(id, userId);
    if (
      recording.status !== 'COMPLETED' ||
      !recording.s3Key ||
      !recording.sizeBytes ||
      !recording.durationSeconds
    )
      recordingError(
        409,
        'RECORDING_NOT_READY',
        'A completed recording is required',
      );
    const revision = createHash('sha256')
      .update(
        JSON.stringify([
          recording.id,
          recording.s3Key,
          String(recording.sizeBytes),
          recording.durationSeconds,
          recording.completedAt,
        ]),
      )
      .digest('hex');

    return {
      recordingId: id,
      revision,
      sizeBytes: Number(recording.sizeBytes),
      durationSeconds: recording.durationSeconds,
      ...(await this.s3.generateRecordingUrl(recording.s3Key, false, {
        mimeType: recording.mimeType,
        fileName: recording.fileName,
      })),
    };
  }

  async rename(id: string, userId: string, title: string) {
    await this.assertOwner(id, userId);
    if (!title.trim())
      recordingError(400, 'INVALID_TITLE', 'Title cannot be blank');
    await this.prisma.meetingRecording.update({
      where: { id },
      data: { title: title.trim() },
    });

    return this.detail(id, userId);
  }

  async permissions(id: string, userId: string) {
    const permissions = (await this.assertOwner(id, userId, true)).permissions;
    if (!permissions.length) return [];
    const profiles = await this.prisma.userProfileSnapshot.findMany({
      where: { userId: { in: permissions.map((p) => p.userId) } },
      select: { userId: true, fullName: true, email: true, avatarUrl: true },
    });
    const profileById = new Map(
      profiles.map((profile) => [profile.userId, profile]),
    );

    return permissions.map((permission) => ({
      userId: permission.userId,
      canDownload: permission.canDownload,
      profile: profileById.get(permission.userId) ?? null,
    }));
  }

  async share(
    id: string,
    userId: string,
    targetUserId: string,
    canDownload: boolean,
  ) {
    const recording = await this.assertOwner(id, userId);
    if (targetUserId === recording.ownerId)
      recordingError(
        400,
        'RECORDING_PERMISSION_INVALID',
        'The owner already has full access',
      );
    const account = await this.prisma.userProfileSnapshot.findUnique({
      where: { userId: targetUserId },
    });
    if (!account) recordingError(404, 'USER_NOT_FOUND', 'User not found');
    const permission = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockOwnedRecording(tx, id, userId);
      if (current.status !== 'COMPLETED')
        recordingError(
          409,
          'RECORDING_NOT_READY',
          'Finish processing before sharing',
        );

      return tx.meetingRecordingPermission.upsert({
        where: {
          recordingId_userId: { recordingId: id, userId: targetUserId },
        },
        create: {
          recordingId: id,
          userId: targetUserId,
          grantedBy: userId,
          canDownload,
        },
        update: { canDownload, grantedBy: userId },
      });
    });
    this.realtime.emitUserEvent(
      targetUserId,
      MeetingEvent.RECORDING_ACCESS_UPDATED,
      { recordingId: id },
    );

    return permission;
  }

  async shareParticipants(id: string, userId: string, canDownload: boolean) {
    const recording = await this.assertOwner(id, userId);
    const recipientIds = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM meetings WHERE id = ${recording.meetingId}::uuid FOR UPDATE`;
        const current = await this.lockOwnedRecording(tx, id, userId);
        const cutoff = current.stopRequestedAt ?? current.stoppedAt;
        if (current.status !== 'COMPLETED' || !cutoff)
          recordingError(
            409,
            'RECORDING_NOT_READY',
            'Finish processing before sharing with attendees',
          );
        // Lock recipients so removal either precedes this grant or revokes it afterwards.
        const recipients = await tx.$queryRaw<{ userId: string }[]>`
        SELECT p.user_id AS "userId" FROM meeting_participants p
        WHERE p.meeting_id = ${recording.meetingId}::uuid
          AND p.user_id <> ${userId}::uuid AND p.status <> 'REMOVED'
          AND (p.joined_at <= ${cutoff} OR EXISTS (
            SELECT 1 FROM meeting_events e WHERE e.meeting_id = p.meeting_id
              AND e.actor_id = p.user_id AND e.type = 'PARTICIPANT_JOINED'
              AND e.created_at <= ${cutoff}
          ))
        ORDER BY p.id FOR UPDATE OF p`;
        const ids = recipients.map((recipient) => recipient.userId);
        if (!ids.length) return ids;
        const accountCount = await tx.userProfileSnapshot.count({
          where: { userId: { in: ids } },
        });
        if (accountCount !== ids.length)
          recordingError(
            404,
            'USER_NOT_FOUND',
            'An attendee account is unavailable',
          );
        await this.upsertAttendeePermissions(tx, ids, {
          recordingId: id,
          grantedBy: userId,
          canDownload,
        });

        return ids;
      },
      { timeout: RECORDING_SHARE_TRANSACTION_TIMEOUT_MS },
    );
    for (const recipientId of recipientIds)
      this.realtime.emitUserEvent(
        recipientId,
        MeetingEvent.RECORDING_ACCESS_UPDATED,
        { recordingId: id },
      );

    return { sharedCount: recipientIds.length };
  }

  async revoke(id: string, userId: string, targetUserId: string) {
    await this.assertOwner(id, userId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockOwnedRecording(tx, id, userId);
      await tx.meetingRecordingPermission.deleteMany({
        where: { recordingId: id, userId: targetUserId },
      });
    });
    this.realtime.emitUserEvent(
      targetUserId,
      MeetingEvent.RECORDING_ACCESS_UPDATED,
      { recordingId: id },
    );

    return { revoked: true };
  }

  async delete(id: string, userId: string) {
    const recording = await this.assertAccess(id, userId, true);
    if (recording.ownerId !== userId)
      recordingError(
        403,
        'RECORDING_FORBIDDEN',
        'Only the owner can delete recordings',
      );
    const recipientIds = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM meeting_recordings WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.meetingRecording.findUniqueOrThrow({
        where: { id },
      });
      if (ACTIVE_RECORDING_STATUSES.includes(current.status))
        recordingError(
          409,
          'RECORDING_ALREADY_ACTIVE',
          'Stop and finish processing before deleting',
        );
      const permissions = await tx.meetingRecordingPermission.findMany({
        where: { recordingId: id },
        select: { userId: true },
      });
      await tx.meetingRecording.update({
        where: { id },
        data: {
          status: 'DELETED',
          deletedAt: new Date(),
          version: { increment: 1 },
        },
      });
      await tx.meetingRecordingPermission.deleteMany({
        where: { recordingId: id },
      });
      await tx.meetingRecordingJob.upsert({
        where: { recordingId_kind: { recordingId: id, kind: 'DELETE' } },
        create: { recordingId: id, kind: 'DELETE' },
        update: {},
      });

      return permissions.map((permission) => permission.userId);
    });
    for (const recipient of new Set([userId, ...recipientIds]))
      this.realtime.emitUserEvent(recipient, MeetingEvent.RECORDING_DELETED, {
        recordingId: id,
      });

    return { id, status: 'DELETED' };
  }

  private async assertAccess(
    id: string,
    userId: string,
    allowDeleted = false,
    allPermissions = false,
  ): Promise<RecordingWithAccess> {
    const recording = await this.prisma.meetingRecording.findUnique({
      where: { id },
      include: {
        ...recordingInclude,
        permissions: {
          ...recordingInclude.permissions,
          ...(allPermissions ? {} : { where: { userId } }),
        },
      },
    });
    if (
      !recording ||
      (!allowDeleted && recording.status === 'DELETED') ||
      (recording.ownerId !== userId &&
        !recording.permissions.some((p) => p.userId === userId))
    )
      recordingError(404, 'RECORDING_NOT_FOUND', 'Recording not found');

    return recording;
  }

  private async assertOwner(
    id: string,
    userId: string,
    allPermissions = false,
  ) {
    const recording = await this.assertAccess(
      id,
      userId,
      false,
      allPermissions,
    );
    if (recording.ownerId !== userId)
      recordingError(
        403,
        'RECORDING_FORBIDDEN',
        'Only the owner can manage recordings',
      );

    return recording;
  }

  private async lockOwnedRecording(
    tx: Prisma.TransactionClient,
    id: string,
    userId: string,
  ) {
    await tx.$queryRaw`SELECT id FROM meeting_recordings WHERE id = ${id}::uuid FOR UPDATE`;
    const recording = await tx.meetingRecording.findUniqueOrThrow({
      where: { id },
    });
    if (recording.status === 'DELETED')
      recordingError(404, 'RECORDING_NOT_FOUND', 'Recording not found');
    if (recording.ownerId !== userId)
      recordingError(
        403,
        'RECORDING_FORBIDDEN',
        'Only the owner can manage recordings',
      );

    return recording;
  }

  private async upsertAttendeePermissions(
    tx: Prisma.TransactionClient,
    recipientIds: string[],
    grant: RecordingAccessGrant,
  ) {
    const now = new Date();
    for (
      let offset = 0;
      offset < recipientIds.length;
      offset += RECORDING_PERMISSION_BATCH_SIZE
    ) {
      const values = recipientIds
        .slice(offset, offset + RECORDING_PERMISSION_BATCH_SIZE)
        .map(
          (recipientId) => Prisma.sql`
          (${randomUUID()}::uuid, ${grant.recordingId}::uuid, ${recipientId}::uuid,
            ${grant.grantedBy}::uuid, ${grant.canDownload}, ${now}, ${now})`,
        );
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO meeting_recording_permissions
          (id, recording_id, user_id, granted_by, can_download, created_at, updated_at)
        VALUES ${Prisma.join(values)}
        ON CONFLICT (recording_id, user_id) DO UPDATE SET
          can_download = EXCLUDED.can_download,
          granted_by = EXCLUDED.granted_by, updated_at = EXCLUDED.updated_at`);
    }
  }

  async admitWaitingRecordings() {
    if (!(await firstWaiting(this.prisma))) return;
    const admittedRooms: {
      meetingId: string;
      recordingId: string;
      version: number;
    }[] = [];
    let cancelledAny = false;
    await this.prisma.$transaction(async (tx) => {
      const slots = await availableSlots(tx);
      for (let i = 0; i < Math.min(slots, 8); i++) {
        const job = await firstWaiting(tx);
        if (!job) break;
        if (await queueCancelReason(tx, job)) {
          await enqueueRecordingStop(tx, job.recording);
          cancelledAny = true;
          continue;
        }
        const claimed = await tx.meetingRecording.updateMany({
          where: {
            id: job.recordingId,
            status: 'STARTING',
            failureCode: 'WAITING_FOR_CAPACITY',
            stopRequestedAt: null,
          },
          data: { failureCode: null, version: { increment: 1 } },
        });
        if (!claimed.count) break;
        await tx.meetingRecordingJob.update({
          where: { id: job.id },
          data: { state: 'PENDING', nextAttemptAt: new Date() },
        });
        admittedRooms.push({
          meetingId: job.recording.meetingId,
          recordingId: job.recordingId,
          version: job.recording.version + 1,
        });
      }
    });
    for (const item of admittedRooms) {
      this.realtime.emitMeetingEvent(
        item.meetingId,
        MeetingEvent.RECORDING_UPDATED,
        {
          meetingId: item.meetingId,
          recordingId: item.recordingId,
          version: item.version,
          queueAdmitted: true,
        },
      );
    }
    if (cancelledAny) recordingWorkerEvents.emit('wake');
  }

  private requestKey(
    userId: string,
    meetingId: string,
    kind: string,
    key?: string,
  ) {
    if (!key || key.length > 128 || !/^[A-Za-z0-9_-]+$/.test(key))
      recordingError(
        400,
        'IDEMPOTENCY_KEY_REQUIRED',
        'A valid Idempotency-Key header is required',
      );

    return `${userId}:${meetingId}:${kind}:${key}`;
  }

  private async replay(
    job: { recordingId: string; requestHash: string | null },
    userId: string,
    hash: string,
  ) {
    if (job.requestHash !== hash)
      recordingError(
        409,
        'IDEMPOTENCY_CONFLICT',
        'This key was used for a different request',
      );
    const recording = await this.prisma.meetingRecording.findUniqueOrThrow({
      where: { id: job.recordingId },
    });
    if (recording.startedBy !== userId)
      recordingError(403, 'RECORDING_FORBIDDEN', 'Recording access denied');

    return { id: recording.id, status: recording.status };
  }
}
