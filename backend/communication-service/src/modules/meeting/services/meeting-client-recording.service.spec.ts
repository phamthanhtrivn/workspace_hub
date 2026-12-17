/* eslint-disable @typescript-eslint/require-await -- Test doubles implement asynchronous contracts. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MeetingRecordingStatus } from '@prisma/client';
import { S3Service } from '../../../infrastructure/s3/s3.service';
import { MeetingRecordingService } from './meeting-recording.service';
import { MeetingRecordingWorker } from './meeting-recording.worker';

function makeClientRecordingFixture() {
  const emittedMeeting: { meetingId: string; event: string; payload: unknown }[] = [];
  const emittedUser: { userId: string; event: string; payload: unknown }[] = [];
  const abortedUploads: { s3Key: string; uploadId: string }[] = [];
  const recordings = new Map<string, Record<string, unknown>>();
  const participants = new Map<string, { role: string; status: string; canRecord: boolean }>([
    ['host-1', { role: 'HOST', status: 'JOINED', canRecord: false }],
    ['member-1', { role: 'PARTICIPANT', status: 'JOINED', canRecord: true }],
    ['viewer-1', { role: 'PARTICIPANT', status: 'JOINED', canRecord: false }],
  ]);

  const meeting = {
    id: 'meeting-1',
    joinToken: 'join-token-1',
    title: 'Weekly Sync',
    status: 'LIVE',
    createdBy: 'host-1',
    hostId: 'host-1',
    autoRecord: false,
    recordingLayout: 'speaker',
    roomName: 'room-1',
  };

  let uploadCounter = 0;

  const prisma = {
    meeting: {
      findUnique: async () => meeting,
      findUniqueOrThrow: async () => meeting,
    },
    meetingParticipant: {
      findUnique: async ({
        where,
      }: {
        where: { meetingId_userId: { userId: string } };
      }) => participants.get(where.meetingId_userId.userId) ?? null,
    },
    meetingRecording: {
      findMany: async ({
        where,
      }: {
        where?: { meetingId?: string; status?: { in: string[] } };
      }) =>
        [...recordings.values()].filter(
          (r) =>
            (!where?.meetingId || r.meetingId === where.meetingId) &&
            (!where?.status?.in || where.status.in.includes(String(r.status))),
        ),
      findFirst: async ({
        where,
      }: {
        where: { meetingId?: string; startedBy?: string; status?: { in: string[] } };
      }) =>
        [...recordings.values()].find(
          (r) =>
            (!where.meetingId || r.meetingId === where.meetingId) &&
            (!where.startedBy || r.startedBy === where.startedBy) &&
            (!where.status?.in || where.status.in.includes(String(r.status))),
        ) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) =>
        recordings.get(where.id) ?? null,
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const rec = recordings.get(where.id);
        if (!rec) throw new Error('Not found');
        return rec;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        for (const existing of recordings.values()) {
          if (
            existing.meetingId === data.meetingId &&
            existing.startedBy === data.startedBy &&
            ['STARTING', 'RECORDING', 'PAUSING', 'PAUSED', 'PROCESSING'].includes(
              String(existing.status),
            )
          ) {
            const err = Object.assign(new Error('Unique violation'), { code: 'P2002' });
            throw err;
          }
        }
        const row: Record<string, unknown> = {
          version: 0,
          requestedAt: new Date(),
          updatedAt: new Date(),
          stoppedAt: null,
          stopRequestedAt: null,
          completedAt: null,
          failureCode: null,
          ...data,
        };
        recordings.set(String(row.id), row);
        return row;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const current = recordings.get(where.id);
        if (!current) throw new Error('Not found');
        const nextVersion =
          typeof data.version === 'object' && data.version !== null
            ? Number(current.version ?? 0) + 1
            : current.version;
        const updated = {
          ...current,
          ...data,
          version: nextVersion,
          updatedAt: new Date(),
        };
        recordings.set(where.id, updated);
        return updated;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        const current = recordings.get(String(where.id));
        if (!current) return { count: 0 };
        if (where.version !== undefined && current.version !== where.version)
          return { count: 0 };
        if (where.status !== undefined && current.status !== where.status)
          return { count: 0 };
        const nextVersion =
          typeof data.version === 'object' && data.version !== null
            ? Number(current.version ?? 0) + 1
            : current.version;
        recordings.set(String(where.id), {
          ...current,
          ...data,
          version: nextVersion,
          updatedAt: new Date(),
        });
        return { count: 1 };
      },
    },
    meetingRecordingJob: {
      findUnique: async () => null,
      create: async () => ({}),
      upsert: async () => ({}),
    },
    meetingRecordingPermission: {
      findMany: async () => [],
    },
    $queryRaw: async () => [],
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };

  const s3 = {
    isRecordingBucketConfigured: () => true,
    createRecordingMultipartUpload: async (s3Key: string) => {
      uploadCounter += 1;
      return { uploadId: `upload-${uploadCounter}-${s3Key}` };
    },
    generateRecordingPartUploadUrl: async (
      s3Key: string,
      uploadId: string,
      partNumber: number,
    ) => ({
      url: `https://s3.test/${s3Key}?uploadId=${uploadId}&partNumber=${partNumber}`,
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
    }),
    completeRecordingMultipartUpload: async () => ({ sizeBytes: 12345n }),
    abortRecordingMultipartUpload: async (s3Key: string, uploadId: string) => {
      abortedUploads.push({ s3Key, uploadId });
    },
  };

  const livekit = {
    recordingReadiness: async () => ({
      ready: false,
      code: 'RECORDING_UNAVAILABLE',
      reason: 'Egress disabled',
    }),
  };

  const policy = {
    assertJoinedMeetingParticipant: async ({ userId }: { userId: string }) => {
      const participant = participants.get(userId);
      if (!participant) throw new Error('Not joined');
      return { meeting, participant };
    },
  };

  const realtime = {
    emitMeetingEvent: (meetingId: string, event: string, payload: unknown) => {
      emittedMeeting.push({ meetingId, event, payload });
    },
    emitUserEvent: (userId: string, event: string, payload: unknown) => {
      emittedUser.push({ userId, event, payload });
    },
  };

  const service = new MeetingRecordingService(
    prisma as never,
    livekit as never,
    s3 as never,
    policy as never,
    realtime as never,
  );

  return {
    service,
    recordings,
    abortedUploads,
    emittedMeeting,
    emittedUser,
    meeting,
  };
}

void test('S3Service.generateRecordingUrl respects stored mimeType and fileName for webm and mp4', async () => {
  process.env.AWS_S3_BUCKET_NAME = 'test-bucket';
  process.env.AWS_REGION = 'ap-southeast-1';
  process.env.AWS_ACCESS_KEY = 'test-key';
  process.env.AWS_SECRET_KEY = 'test-secret';
  const s3 = new S3Service();
  const webmInline = await s3.generateRecordingUrl(
    'recordings/m1/r1.webm',
    false,
    { mimeType: 'video/webm', fileName: 'r1.webm' },
  );
  assert.match(webmInline.url, /response-content-type=video%2Fwebm/);
  const webmDownload = await s3.generateRecordingUrl(
    'recordings/m1/r1.webm',
    true,
    { mimeType: 'video/webm', fileName: 'r1.webm' },
  );
  assert.match(webmDownload.url, /filename%3D%22r1\.webm%22/);
});

void test('client recording init, part-url, complete, multi-user concurrency, and abort lifecycle', async () => {
  const f = makeClientRecordingFixture();

  // Status shows client mode available even when Egress is down.
  const initialStatus = await f.service.status('join-token-1', 'host-1');
  assert.equal((initialStatus as { recordingMode?: string }).recordingMode, 'client');
  assert.equal(
    (initialStatus as { clientRecordingAvailable?: boolean }).clientRecordingAvailable,
    true,
  );
  assert.equal(
    (initialStatus as { capabilities: { canStartClient?: boolean } }).capabilities
      .canStartClient,
    true,
  );

  // Unpermitted viewer cannot init.
  await assert.rejects(
    (f.service as unknown as {
      initClientRecording: (t: string, u: string, dto: { mimeType: string }) => Promise<unknown>;
    }).initClientRecording('join-token-1', 'viewer-1', {
      mimeType: 'video/webm;codecs=vp9,opus',
    }),
  );

  // Host and permitted member can both record concurrently in the same meeting.
  const svc = f.service as unknown as {
    initClientRecording: (
      t: string,
      u: string,
      dto: { mimeType: string },
    ) => Promise<{ recordingId: string; uploadId: string; s3Key: string; partSizeBytes: number }>;
    getClientPartUploadUrl: (
      t: string,
      u: string,
      id: string,
      dto: { partNumber: number },
    ) => Promise<{ url: string; expiresAt: string; partNumber: number }>;
    completeClientRecording: (
      t: string,
      u: string,
      id: string,
      dto: { parts: { partNumber: number; etag: string }[]; durationSeconds: number },
    ) => Promise<{ id: string; status: string; sizeBytes: string; durationSeconds: number }>;
    abortClientRecording: (
      t: string,
      u: string,
      id: string,
      dto?: { reason?: string },
    ) => Promise<{ id: string; status: string }>;
  };

  const hostRec = await svc.initClientRecording('join-token-1', 'host-1', {
    mimeType: 'video/webm;codecs=vp9,opus',
  });
  const memberRec = await svc.initClientRecording('join-token-1', 'member-1', {
    mimeType: 'video/mp4;codecs=avc1,mp4a.40.2',
  });
  assert.ok(hostRec.recordingId !== memberRec.recordingId);
  assert.match(hostRec.s3Key, /\.webm$/);
  assert.match(memberRec.s3Key, /\.mp4$/);

  // Same user cannot start a second active recording simultaneously.
  await assert.rejects(
    svc.initClientRecording('join-token-1', 'host-1', { mimeType: 'video/webm' }),
  );

  // Status reflects activeRecordersCount = 2 and each user's own recording.
  const hostStatus = await f.service.status('join-token-1', 'host-1');
  assert.equal((hostStatus as { activeRecordersCount?: number }).activeRecordersCount, 2);
  assert.equal((hostStatus as { myRecording?: { id: string } }).myRecording?.id, hostRec.recordingId);

  // Other user cannot get part URL for host's recording.
  await assert.rejects(
    svc.getClientPartUploadUrl('join-token-1', 'member-1', hostRec.recordingId, { partNumber: 1 }),
  );

  const partUrl = await svc.getClientPartUploadUrl(
    'join-token-1',
    'host-1',
    hostRec.recordingId,
    { partNumber: 1 },
  );
  assert.match(partUrl.url, /partNumber=1/);

  // Complete host recording.
  const completed = await svc.completeClientRecording(
    'join-token-1',
    'host-1',
    hostRec.recordingId,
    { parts: [{ partNumber: 1, etag: '"abc"' }], durationSeconds: 42 },
  );
  assert.equal(completed.status, MeetingRecordingStatus.COMPLETED);
  assert.equal(completed.sizeBytes, '12345');
  assert.equal(completed.durationSeconds, 42);
  assert.equal(f.recordings.get(hostRec.recordingId)?.uploadId, null);
  assert.equal(f.recordings.get(hostRec.recordingId)?.ownerId, 'host-1');

  // Abort member recording.
  const aborted = await svc.abortClientRecording(
    'join-token-1',
    'member-1',
    memberRec.recordingId,
    { reason: 'UPLOAD_ABORTED' },
  );
  assert.equal(aborted.status, MeetingRecordingStatus.FAILED);
  assert.equal(f.abortedUploads.length, 1);
  assert.equal(f.abortedUploads[0].uploadId, memberRec.uploadId);
});

void test('status keeps recording banner active when one recorder pauses while another is still recording', async () => {
  const f = makeClientRecordingFixture();
  const svc = f.service as unknown as {
    initClientRecording: (
      t: string,
      u: string,
      dto: { mimeType: string },
    ) => Promise<{ recordingId: string }>;
  };

  const hostRec = await svc.initClientRecording('join-token-1', 'host-1', {
    mimeType: 'video/webm',
  });
  await svc.initClientRecording('join-token-1', 'member-1', {
    mimeType: 'video/webm',
  });

  // Pause host's recording while member-1 is still RECORDING.
  await f.service.pause('join-token-1', 'host-1', hostRec.recordingId, 'pause-key-1');
  const hostStatus = await f.service.status('join-token-1', 'host-1');
  assert.equal(hostStatus.myRecording?.status, MeetingRecordingStatus.PAUSED);
  assert.equal(hostStatus.recording?.status, MeetingRecordingStatus.RECORDING);
});

void test('MeetingRecordingWorker.reconcile aborts stale client uploads and respects post-meeting grace period', async () => {
  const aborted: { key: string; uploadId: string }[] = [];
  const failedUpdates: { id: string; code: string }[] = [];
  const now = Date.now();
  const rows = [
    {
      id: 'fresh-live',
      meetingId: 'm1',
      layout: 'client',
      status: 'RECORDING',
      uploadId: 'u-fresh',
      s3Key: 'recordings/m1/fresh.webm',
      updatedAt: new Date(now - 60_000),
      requestedAt: new Date(now - 60_000),
      version: 0,
      meeting: { status: 'LIVE', endedAt: null },
    },
    {
      id: 'stale-live',
      meetingId: 'm1',
      layout: 'client',
      status: 'RECORDING',
      uploadId: 'u-stale',
      s3Key: 'recordings/m1/stale.webm',
      updatedAt: new Date(now - 35 * 60_000),
      requestedAt: new Date(now - 40 * 60_000),
      version: 0,
      meeting: { status: 'LIVE', endedAt: null },
    },
    {
      id: 'ended-grace',
      meetingId: 'm2',
      layout: 'client',
      status: 'RECORDING',
      uploadId: 'u-grace',
      s3Key: 'recordings/m2/grace.webm',
      updatedAt: new Date(now - 60_000),
      requestedAt: new Date(now - 120_000),
      version: 0,
      meeting: { status: 'ENDED', endedAt: new Date(now - 60_000) },
    },
    {
      id: 'ended-expired',
      meetingId: 'm3',
      layout: 'client',
      status: 'RECORDING',
      uploadId: 'u-expired',
      s3Key: 'recordings/m3/expired.webm',
      updatedAt: new Date(now - 6 * 60_000),
      requestedAt: new Date(now - 10 * 60_000),
      version: 0,
      meeting: { status: 'ENDED', endedAt: new Date(now - 6 * 60_000) },
    },
  ];

  const prisma = {
    meetingRecording: {
      findMany: async () => rows,
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { status?: string; failureCode?: string };
      }) => {
        if (data.status === 'FAILED') {
          failedUpdates.push({ id: where.id, code: String(data.failureCode) });
        }
        return { count: 1 };
      },
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => ({
        ...rows.find((r) => r.id === where.id)!,
        permissions: [],
        ownerId: 'host-1',
        status: 'FAILED',
      }),
    },
    meetingRecordingJob: {
      findUnique: async () => null,
      create: async () => ({}),
      upsert: async () => ({}),
    },
  };

  const s3 = {
    abortRecordingMultipartUpload: async (key: string, uploadId: string) => {
      aborted.push({ key, uploadId });
    },
  };

  const worker = new MeetingRecordingWorker(
    prisma as never,
    { listRecordings: async () => [], isRecordingConfigured: () => false } as never,
    s3 as never,
    { emitMeetingEvent: () => {}, emitUserEvent: () => {} } as never,
    { emit: () => ({ pipe: () => ({}) }) } as never,
  );

  await worker.reconcile();

  assert.deepEqual(
    aborted.map((a) => a.uploadId).sort(),
    ['u-expired', 'u-stale'],
  );
  assert.deepEqual(
    failedUpdates.map((f) => f.id).sort(),
    ['ended-expired', 'stale-live'],
  );
});
