import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { serviceRequire } from '../support.mjs';
import { until } from '../support.mjs';
import { holdProvider } from './helpers.mjs';

export function registerRecordingTests(h) {
  test('RECORDING-01: permission requests deduplicate, expire and only the current host can decide', async () => {
    const meeting = await h.instant();
    await h.join(meeting);
    await h.join(meeting, 'other');
    await h.request(`/${meeting.joinToken}/recordings`, {
      actor: h.actors.member,
      method: 'POST',
      body: {},
      headers: { 'idempotency-key': randomUUID() },
      status: 403,
    });
    const request = () =>
      h.request(`/${meeting.joinToken}/recordings/permission-requests`, {
        actor: h.actors.member,
        method: 'POST',
        body: {},
        status: 200,
      });
    const [first, replay] = await Promise.all([request(), request()]);
    assert.equal(first.payload.id, replay.payload.id);
    const path = `/${meeting.joinToken}/recordings/permission-requests/${first.payload.id}`;
    await h.request(path, {
      actor: h.actors.other,
      method: 'PATCH',
      body: { approve: true },
      status: 403,
    });
    await h.request(path, {
      method: 'PATCH',
      body: { approve: true },
      status: 200,
    });
    await h.request(path, {
      method: 'PATCH',
      body: { approve: true },
      status: 200,
    });
    assert.equal(
      (
        await h.request(`/${meeting.joinToken}/recordings/status`, {
          actor: h.actors.member,
        })
      ).payload.capabilities.canStart,
      true,
    );
    await h.request(
      `/${meeting.joinToken}/participants/${h.actors.member.id}/recording-permission`,
      { method: 'PATCH', body: { canRecord: false }, status: 200 },
    );
    await h.db.meetingParticipant.updateMany({
      where: { meetingId: meeting.id, userId: h.actors.other.id },
      data: {
        recordingRequestId: randomUUID(),
        recordingRequestedAt: new Date(Date.now() - 180000),
        recordingRequestState: 'PENDING',
      },
    });
    const expired = await h.db.meetingParticipant.findUniqueOrThrow({
      where: {
        meetingId_userId: { meetingId: meeting.id, userId: h.actors.other.id },
      },
    });
    await h.request(
      `/${meeting.joinToken}/recordings/permission-requests/${expired.recordingRequestId}`,
      { method: 'PATCH', body: { approve: true }, status: 409 },
    );
  });

  test('RECORDING-02: concurrent starts with the same idempotency key both replay the same recording', async () => {
    const meeting = await h.instant(),
      key = randomUUID();
    const path = '/twirp/livekit.Egress/ListEgress';
    let release;
    h.providers.holds.set(
      path,
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const before = h.providers.calls.filter(
      (call) => call.path === path,
    ).length;
    const start = () =>
      h.request(`/${meeting.joinToken}/recordings`, {
        method: 'POST',
        body: { layout: 'speaker' },
        headers: { 'idempotency-key': key },
      });
    const pending = Promise.all([start(), start()]);
    try {
      await until(
        () =>
          h.providers.calls.filter((call) => call.path === path).length >=
          before + 2,
        'both starts passed replay lookup',
        5000,
      );
    } finally {
      release();
      h.providers.holds.delete(path);
    }
    const [first, replay] = await pending;
    assert.deepEqual([first.status, replay.status], [202, 202]);
    assert.equal(first.payload.id, replay.payload.id);
    assert.equal(
      await h.db.meetingRecordingJob.count({
        where: { recordingId: first.payload.id, kind: 'START' },
      }),
      1,
    );
  });

  test('RECORDING-03: real worker consumes START and signed egress completion verifies storage; replay is stable', async () => {
    const meeting = await h.instant();
    h.mediaAvailable = false;
    const start = await h.request(`/${meeting.joinToken}/recordings`, {
      method: 'POST',
      body: {},
      headers: { 'idempotency-key': randomUUID() },
      status: 202,
    });
    // Keep reconciliation out of this controlled queue drain; it has separate webhook coverage.
    h.worker.nextReconcileAt = Date.now() + 60000;
    h.worker.nextAutoAt = Date.now() + 60000;
    await h.worker.tick();
    const recording = await h.db.meetingRecording.findUniqueOrThrow({
      where: { id: start.payload.id },
    });
    assert.equal(
      recording.status,
      'RECORDING',
      JSON.stringify({
        calls: h.providers.calls.slice(-4),
        jobs: await h.db.meetingRecordingJob.findMany({
          where: { recordingId: recording.id },
        }),
      }),
    );
    assert.ok(recording.livekitEgressId);
    assert.equal(
      (
        await h.db.meetingRecordingJob.findFirstOrThrow({
          where: { recordingId: recording.id, kind: 'START' },
        })
      ).state,
      'DONE',
    );
    h.providers.objects.set(recording.s3Key, Buffer.from('audit-video'));
    const now = BigInt(Date.now()) * 1000000n;
    const body = {
      event: 'egress_ended',
      id: randomUUID(),
      egressInfo: {
        egressId: recording.livekitEgressId,
        roomName: meeting.roomName,
        status: 'EGRESS_COMPLETE',
        startedAt: String(now - 10000000000n),
        endedAt: String(now),
        updatedAt: String(now),
        fileResults: [
          { filename: recording.s3Key, size: '11', duration: '10000000000' },
        ],
      },
    };
    const auth = h.sign(
      {
        iss: 'meeting-audit',
        exp: Math.floor(Date.now() / 1000) + 60,
        sha256: createHash('sha256')
          .update(JSON.stringify(body))
          .digest('base64'),
      },
      h.keys.LIVEKIT_API_SECRET,
    );
    for (let i = 0; i < 2; i++)
      await h.request('/livekit/webhook', {
        actor: null,
        method: 'POST',
        headers: { authorization: auth },
        body,
        status: 200,
      });
    const completed = await h.db.meetingRecording.findUniqueOrThrow({
      where: { id: recording.id },
    });
    assert.equal(completed.status, 'COMPLETED');
    assert.equal(completed.sizeBytes, 11n);
    assert.equal(completed.durationSeconds, 10);
    const version = completed.version;
    const { EgressInfo } = serviceRequire('communication-service')(
      'livekit-server-sdk',
    );
    await h.worker.applyEgress(
      EgressInfo.fromJson({
        ...body.egressInfo,
        status: 'EGRESS_ACTIVE',
        updatedAt: '1',
      }),
    );
    assert.equal(
      (
        await h.db.meetingRecording.findUniqueOrThrow({
          where: { id: recording.id },
        })
      ).version,
      version,
    );
  });

  test('RECORDING-04: pause/resume enqueue transitions; missing media capability is explicit', async () => {
    const meeting = await h.instant();
    const recording = await h.readyRecording(meeting, {
      status: 'RECORDING',
      segmentKey: 'segments/audit.mp4',
      completedAt: null,
      stoppedAt: null,
    });
    const pause = await h.request(
      `/${meeting.joinToken}/recordings/${recording.id}/pause`,
      {
        method: 'POST',
        body: {},
        headers: { 'idempotency-key': randomUUID() },
        status: 202,
      },
    );
    assert.equal(pause.payload.status, 'PAUSING');
    await h.db.meetingRecording.update({
      where: { id: recording.id },
      data: { status: 'PAUSED' },
    });
    const resume = await h.request(
      `/${meeting.joinToken}/recordings/${recording.id}/resume`,
      {
        method: 'POST',
        body: {},
        headers: { 'idempotency-key': randomUUID() },
        status: 202,
      },
    );
    assert.equal(resume.payload.status, 'STARTING');
    h.mediaAvailable = false;
    await h.request(`/${meeting.joinToken}/recordings/${recording.id}/pause`, {
      method: 'POST',
      body: {},
      headers: { 'idempotency-key': randomUUID() },
      status: 503,
    });
  });

  test('RECORDING-05: view/download permissions, owner-only mutations and durable shared access', async () => {
    const meeting = await h.instant();
    await h.join(meeting);
    const recording = await h.readyRecording(meeting);
    await h.request(`/recordings/${recording.id}`, {
      actor: h.actors.member,
      status: 404,
    });
    await h.request(
      `/recordings/${recording.id}/permissions/${h.actors.member.id}`,
      {
        method: 'PUT',
        body: { canView: true, canDownload: false },
        status: 200,
      },
    );
    const login = {
      token: h.sign({ ...h.actors.member.claims, jti: randomUUID() }),
    };
    await h.request(`/recordings/${recording.id}/playback-url`, {
      actor: login,
      method: 'POST',
      body: {},
      status: 200,
    });
    await h.request(`/recordings/${recording.id}/download-url`, {
      actor: login,
      method: 'POST',
      body: {},
      status: 403,
    });
    await h.request(`/recordings/${recording.id}`, {
      actor: login,
      method: 'PATCH',
      body: { title: 'Foreign rename' },
      status: 403,
    });
    await h.request(`/recordings/${recording.id}`, {
      method: 'PATCH',
      body: { title: 'Renamed' },
      status: 200,
    });
    const listing = await h.request('/recordings?scope=shared', {
      actor: login,
      status: 200,
    });
    assert.ok(listing.payload.items.some((row) => row.id === recording.id));
    await h.request(
      `/recordings/${recording.id}/permissions/${h.actors.member.id}`,
      {
        method: 'PUT',
        body: { canView: true, canDownload: true },
        status: 200,
      },
    );
    await h.request(`/recordings/${recording.id}/download-url`, {
      actor: login,
      method: 'POST',
      body: {},
      status: 200,
    });
    await h.request(
      `/recordings/${recording.id}/permissions/${h.actors.member.id}`,
      { method: 'DELETE', status: 200 },
    );
    await h.request(`/recordings/${recording.id}/playback-url`, {
      actor: login,
      method: 'POST',
      body: {},
      status: 404,
    });
  });

  test('RECORDING-06: permission revoked during URL signing cannot return a fresh playback URL', async () => {
    const meeting = await h.instant(),
      recording = await h.readyRecording(meeting);
    await h.request(
      `/recordings/${recording.id}/permissions/${h.actors.member.id}`,
      {
        method: 'PUT',
        body: { canView: true, canDownload: false },
        status: 200,
      },
    );
    const result = await holdProvider(
      h,
      '/storage/sign',
      () =>
        h.request(`/recordings/${recording.id}/playback-url`, {
          actor: h.actors.member,
          method: 'POST',
          body: {},
        }),
      () =>
        h.request(
          `/recordings/${recording.id}/permissions/${h.actors.member.id}`,
          { method: 'DELETE', status: 200 },
        ),
    );
    assert.equal(
      result.status,
      404,
      'revoked access follows the existing not-found contract',
    );
  });

  test('RECORDING-13: download-only revocation during signing blocks download but keeps viewing', async () => {
    const meeting = await h.instant(),
      recording = await h.readyRecording(meeting);
    await h.request(
      `/recordings/${recording.id}/permissions/${h.actors.member.id}`,
      {
        method: 'PUT',
        body: { canView: true, canDownload: true },
        status: 200,
      },
    );
    const response = await holdProvider(
      h,
      '/storage/sign',
      () =>
        h.request(`/recordings/${recording.id}/download-url`, {
          actor: h.actors.member,
          method: 'POST',
          body: {},
        }),
      () =>
        h.request(
          `/recordings/${recording.id}/permissions/${h.actors.member.id}`,
          {
            method: 'PUT',
            body: { canView: true, canDownload: false },
            status: 200,
          },
        ),
    );
    assert.equal(response.status, 403);
    await h.request(`/recordings/${recording.id}/playback-url`, {
      actor: h.actors.member,
      method: 'POST',
      body: {},
      status: 200,
    });
  });

  test('RECORDING-07: delete is owner-only, denies playback immediately and worker removes the object', async () => {
    const meeting = await h.instant(),
      recording = await h.readyRecording(meeting);
    await h.request(
      `/recordings/${recording.id}/permissions/${h.actors.member.id}`,
      {
        method: 'PUT',
        body: { canView: true, canDownload: true },
        status: 200,
      },
    );
    await h.request(`/recordings/${recording.id}`, {
      actor: h.actors.member,
      method: 'DELETE',
      status: 403,
    });
    await h.request(`/recordings/${recording.id}`, {
      method: 'DELETE',
      status: 202,
    });
    await h.request(`/recordings/${recording.id}/playback-url`, {
      method: 'POST',
      body: {},
      status: 404,
    });
    h.worker.nextReconcileAt = Date.now() + 60000;
    h.worker.nextAutoAt = Date.now() + 60000;
    await h.worker.tick();
    assert.equal(h.providers.objects.has(recording.s3Key), false);
    assert.equal(
      await h.db.meetingRecordingPermission.count({
        where: { recordingId: recording.id },
      }),
      0,
    );
  });

  test('RECORDING-08: provider outage and malformed layouts do not enqueue an unusable recording', async () => {
    const meeting = await h.instant();
    await h.request(`/${meeting.joinToken}/recordings`, {
      method: 'POST',
      body: { layout: 'unsupported' },
      headers: { 'idempotency-key': randomUUID() },
      status: 400,
    });
    h.providers.failures.set('/twirp/livekit.Egress/ListEgress', 503);
    const response = await h.request(`/${meeting.joinToken}/recordings`, {
      method: 'POST',
      body: {},
      headers: { 'idempotency-key': randomUUID() },
    });
    assert.equal(
      response.status,
      503,
      JSON.stringify(h.providers.calls.slice(-3)),
    );
    assert.equal(
      await h.db.meetingRecording.count({ where: { meetingId: meeting.id } }),
      0,
    );
  });

  test('RECORDING-09: sequential replay, payload conflict and repeated stop preserve one durable job', async () => {
    const meeting = await h.instant(),
      key = randomUUID();
    const start = () =>
      h.request(`/${meeting.joinToken}/recordings`, {
        method: 'POST',
        body: { layout: 'speaker' },
        headers: { 'idempotency-key': key },
        status: 202,
      });
    const first = await start(),
      replay = await start();
    assert.equal(first.payload.id, replay.payload.id);
    await h.request(`/${meeting.joinToken}/recordings`, {
      method: 'POST',
      body: { layout: 'grid' },
      headers: { 'idempotency-key': key },
      status: 409,
    });
    const stopKey = randomUUID();
    for (let i = 0; i < 2; i++)
      await h.request(
        `/${meeting.joinToken}/recordings/${first.payload.id}/stop`,
        {
          method: 'POST',
          body: {},
          headers: { 'idempotency-key': stopKey },
          status: 202,
        },
      );
    assert.equal(
      await h.db.meetingRecordingJob.count({
        where: {
          recordingId: first.payload.id,
          kind: 'STOP',
          state: 'PENDING',
        },
      }),
      1,
    );
    assert.equal(
      (
        await h.db.meetingRecording.findUniqueOrThrow({
          where: { id: first.payload.id },
        })
      ).status,
      'PROCESSING',
    );
  });

  test('RECORDING-10: attendees share excludes users joining after stop and ownership survives host transfer', async () => {
    const meeting = await h.instant();
    await h.join(meeting);
    const cutoff = new Date();
    const recording = await h.readyRecording(meeting, { stoppedAt: cutoff });
    await h.join(meeting, 'other');
    await h.db.meetingParticipant.updateMany({
      where: { meetingId: meeting.id, userId: h.actors.other.id },
      data: { joinedAt: new Date(cutoff.getTime() + 1000) },
    });
    await h.db.meetingEvent.updateMany({
      where: {
        meetingId: meeting.id,
        actorId: h.actors.other.id,
        type: 'PARTICIPANT_JOINED',
      },
      data: { createdAt: new Date(cutoff.getTime() + 1000) },
    });
    await h.request(`/recordings/${recording.id}/permissions/participants`, {
      method: 'POST',
      body: { canDownload: false },
      status: 200,
    });
    const permissions = await h.db.meetingRecordingPermission.findMany({
      where: { recordingId: recording.id },
    });
    assert.deepEqual(
      permissions.map((permission) => permission.userId),
      [h.actors.member.id],
    );
    await h.request(
      `/${meeting.joinToken}/participants/${h.actors.member.id}/role`,
      { method: 'PATCH', body: { role: 'HOST' }, status: 200 },
    );
    await h.request(`/recordings/${recording.id}`, {
      actor: h.actors.member,
      method: 'PATCH',
      body: { title: 'New host rename' },
      status: 403,
    });
    await h.request(`/recordings/${recording.id}`, {
      method: 'PATCH',
      body: { title: 'Original owner rename' },
      status: 200,
    });
  });

  test('RECORDING-11: automatic recording queues once for a connected host', async () => {
    const meeting = await h.instant({ autoRecord: true });
    await h.worker.requestAutomaticRecording(meeting.roomName);
    await h.worker.requestAutomaticRecording(meeting.roomName);
    assert.equal(
      await h.db.meetingRecording.count({ where: { meetingId: meeting.id } }),
      1,
    );
    assert.equal(
      await h.db.meetingRecordingJob.count({
        where: { recording: { meetingId: meeting.id }, kind: 'START' },
      }),
      1,
    );
  });

  test('RECORDING-12: three rooms record by default and the fourth starts when a slot is released', async () => {
    const rooms = await Promise.all(Array.from({ length: 4 }, () => h.instant()));
    const capacity = process.env.MEETING_RECORDING_MAX_CONCURRENT;
    delete process.env.MEETING_RECORDING_MAX_CONCURRENT;
    let results;
    try {
      results = await Promise.all(
        rooms.map((meeting) =>
          h.request(`/${meeting.joinToken}/recordings`, {
            method: 'POST',
            body: {},
            headers: { 'idempotency-key': randomUUID() },
          }),
        ),
      );
      assert.deepEqual(results.map(result => result.status), [202, 202, 202, 202]);
      h.worker.nextReconcileAt = h.worker.nextAutoAt = Date.now() + 60000;
      await h.worker.tick();
      const entries = await h.db.meetingRecording.findMany({
        where: { id: { in: results.map(result => result.payload.id) } },
      });
      const queued = entries.find(row => row.failureCode === 'WAITING_FOR_CAPACITY');
      const active = entries.filter(row => row.status === 'RECORDING');
      assert.equal(active.length, 3);
      const admitted = active[0];
      assert.ok(queued && admitted);
      await h.recordings.admitWaitingRecordings();
      const job = () => h.db.meetingRecordingJob.findFirstOrThrow({
        where: { recordingId: queued.id, kind: 'START' },
      });
      assert.equal((await job()).state, 'WAITING');
      await h.db.meetingRecording.update({
        where: { id: admitted.id }, data: { status: 'FAILED' },
      });
      await Promise.all([h.recordings.admitWaitingRecordings(), h.recordings.admitWaitingRecordings()]);
      assert.equal((await job()).state, 'PENDING');
      h.worker.nextReconcileAt = h.worker.nextAutoAt = Date.now() + 60000;
      await h.worker.tick();
      assert.equal((await h.db.meetingRecording.findUniqueOrThrow({ where: { id: queued.id } })).status, 'RECORDING');
    } finally {
      if (capacity === undefined)
        delete process.env.MEETING_RECORDING_MAX_CONCURRENT;
      else process.env.MEETING_RECORDING_MAX_CONCURRENT = capacity;
    }
  });

  test('RECORDING-15: cancelling a queued resume only merges existing segments', async () => {
    const room = await h.instant();
    const paused = await h.readyRecording(room, {
      status: 'PAUSED',
      segmentKey: 'segments/first.mp4',
      completedAt: null,
    });
    const capacity = process.env.MEETING_RECORDING_MAX_CONCURRENT;
    process.env.MEETING_RECORDING_MAX_CONCURRENT = '1';
    try {
      await h.readyRecording(await h.instant(), { status: 'RECORDING', completedAt: null });
      const path = '/' + room.joinToken + '/recordings/' + paused.id;
      for (const command of ['resume', 'stop']) {
        await h.request(path + '/' + command, {
          method: 'POST',
          body: {},
          headers: { 'idempotency-key': randomUUID() },
          status: 202,
        });
      }
      h.worker.nextReconcileAt = h.worker.nextAutoAt = Date.now() + 60000;
      await h.worker.tick();
      const saved = await h.db.meetingRecording.findUniqueOrThrow({ where: { id: paused.id } });
      assert.equal(saved.failureCode, 'MERGE_PENDING');
      assert.equal(saved.segmentIndex, paused.segmentIndex);
    } finally {
      if (capacity === undefined) delete process.env.MEETING_RECORDING_MAX_CONCURRENT;
      else process.env.MEETING_RECORDING_MAX_CONCURRENT = capacity;
    }
  });

  test('RECORDING-14: two rooms can start concurrently while a finished Egress awaits upload verification', async () => {
    const processing = await h.instant();
    await h.readyRecording(processing, {
      status: 'PROCESSING',
      failureCode: 'VERIFYING_UPLOAD',
      completedAt: null,
    });
    const rooms = [await h.instant(), await h.instant(), await h.instant()];
    const capacity = process.env.MEETING_RECORDING_MAX_CONCURRENT;
    process.env.MEETING_RECORDING_MAX_CONCURRENT = '2';
    try {
      const results = await Promise.all(
        rooms.map((meeting) =>
          h.request(`/${meeting.joinToken}/recordings`, {
            method: 'POST',
            body: {},
            headers: { 'idempotency-key': randomUUID() },
          }),
        ),
      );
      assert.deepEqual(
        results.map((result) => result.status).sort(),
        [202, 202, 202],
      );

      const waiting = await h.db.meetingRecordingJob.findMany({where: {state: 'WAITING'}});
      assert.equal(waiting.length, 1);
      const index = results.findIndex(result => result.payload.id === waiting[0].recordingId);
      await h.request('/' + rooms[index].joinToken + '/recordings/' + waiting[0].recordingId + '/stop', {
        method: 'POST', body: {}, headers: { 'idempotency-key': randomUUID() },
      });
      h.worker.nextReconcileAt = h.worker.nextAutoAt = Date.now() + 60000;
      await h.worker.tick();
      const cancelled = await h.db.meetingRecording.findUniqueOrThrow({where: {id: waiting[0].recordingId}});
      assert.equal(cancelled.failureCode, 'START_CANCELLED');
      const acceptedRoom =
        rooms[index === 0 ? 1 : 0];
      await h.request(`/${acceptedRoom.joinToken}/recordings`, {
        method: 'POST',
        body: {},
        headers: { 'idempotency-key': randomUUID() },
        status: 409,
      });
    } finally {
      if (capacity !== undefined)
        process.env.MEETING_RECORDING_MAX_CONCURRENT = capacity;
      else delete process.env.MEETING_RECORDING_MAX_CONCURRENT;
    }
  });

  test('RECORDING-18: resume timeout preserves playable media and repairs a stale DONE merge', async () => {
    const room = await h.instant();
    const key = 'segments/' + randomUUID() + '.mp4';
    const bytes = Buffer.from('previous segment');
    const paused = await h.readyRecording(room, {
      status: 'PAUSED', segmentKey: key, completedAt: null,
    });
    h.providers.objects.delete(paused.s3Key);
    h.providers.objects.set(key, bytes);
    await h.db.meetingRecordingSegment.create({
      data: {
        recordingId: paused.id, index: 0, s3Key: key,
        livekitEgressId: 'EG_' + randomUUID(), sizeBytes: BigInt(bytes.length),
        durationSeconds: 10, stoppedAt: new Date(),
      },
    });
    await h.recordings.resume(room.joinToken, h.actors.host.id, paused.id, randomUUID());
    const where = { id: paused.id };
    await h.db.meetingRecording.update({
      where, data: { updatedAt: new Date(Date.now() - 660000) },
    });
    await h.worker.reconcile();
    const merge = { recordingId_kind: { recordingId: paused.id, kind: 'MERGE' } };
    await h.db.meetingRecordingJob.update({ where: merge, data: { state: 'DONE' } });
    await h.worker.reconcile();
    const job = await h.db.meetingRecordingJob.findUniqueOrThrow({ where: merge });
    assert.equal(job.state, 'PENDING');
    const original = h.storage.copyRecording;
    try {
      h.storage.copyRecording = async (from, to) => {
        h.providers.objects.set(to, h.providers.objects.get(from));
      };
      await h.worker.runJob(job);
      const saved = await h.db.meetingRecording.findUniqueOrThrow({ where });
      assert.equal(saved.status, 'COMPLETED');
      assert.equal(saved.segmentIndex, 0);
      assert.deepEqual(h.providers.objects.get(saved.s3Key), bytes);
    } finally {
      h.storage.copyRecording = original;
    }
  });

  test('RECORDING-17: a host resumes the original publisher tab', async () => {
    const room = await h.instant();
    await h.join(room);
    const publisher = h.actors.member.id;
    await h.recordings.grantRecording(room.joinToken, h.actors.host.id, publisher, true);
    const paused = await h.readyRecording(room, {
      status: 'PAUSED', segmentKey: 'segments/tab.mp4', completedAt: null,
      layout: 'app:TR_tab', startedBy: publisher, pauseRequestedAt: new Date(),
    });
    const original = h.livekit.createRoomServiceClient;
    try {
      h.livekit.createRoomServiceClient = function () {
        const client = original.call(this);
        client.getParticipant = async (_, id) => ({
          tracks: id === publisher ? [{ sid: 'TR_tab', name: 'meeting-tab-recording' }] : [],
        });
        return client;
      };
      await h.recordings.resume(room.joinToken, h.actors.host.id, paused.id, randomUUID());
      await h.worker.tick();
      const saved = await h.db.meetingRecording.findUniqueOrThrow({ where: { id: paused.id } });
      assert.equal(saved.status, 'RECORDING');
    } finally {
      h.livekit.createRoomServiceClient = original;
    }
  });

  test('RECORDING-16: a paused segment is private and survives stop before resume dispatch', async () => {
    const room = await h.instant();
    await h.join(room);
    const paused = await h.readyRecording(room, {
      status: 'PAUSED', segmentKey: 'segments/first.mp4', completedAt: null,
    });
    await h.request('/recordings/' + paused.id + '/permissions/participants', {
      method: 'POST', body: { canDownload: false }, status: 409,
    });
    await h.request('/recordings/' + paused.id + '/permissions/' + h.actors.member.id, {
      method: 'PUT', body: { canView: true, canDownload: false }, status: 409,
    });
    for (const command of ['resume', 'stop']) {
      await h.request('/' + room.joinToken + '/recordings/' + paused.id + '/' + command, {
        method: 'POST', body: {}, headers: { 'idempotency-key': randomUUID() }, status: 202,
      });
    }
    await h.worker.tick();
    const saved = await h.db.meetingRecording.findUniqueOrThrow({
      where: { id: paused.id }, include: { jobs: true },
    });
    assert.equal(saved.failureCode, 'MERGE_PENDING');
    assert.equal(saved.segmentIndex, 0);
    assert.ok(saved.jobs.some(job => job.kind === 'MERGE'));
  });
}
