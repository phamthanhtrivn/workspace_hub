import { ClientKafka } from '@nestjs/microservices';
import {
  MeetingRecording,
  MeetingRecordingStatus,
  Prisma,
} from '@prisma/client';
import { lastValueFrom, timeout } from 'rxjs';
import { PrismaService } from '../../../../prisma/prisma.service';
import { MeetingEvent } from '../../../socket/meeting/meeting-socket.events';
import { ACTIVE_RECORDING_STATUSES } from '../../utils/meeting-recording.utils';
import { MeetingRealtimeService } from '../meeting-realtime.service';

export class MeetingRecordingNotifier {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: MeetingRealtimeService,
    private readonly kafka: ClientKafka,
  ) {}

  async fail(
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
      const recording = await this.publish(id);
      const start = recording.livekitEgressId
        ? null
        : await this.prisma.meetingRecordingJob.findUnique({
            where: { recordingId_kind: { recordingId: id, kind: 'START' } },
          });
      if (recording.livekitEgressId || start?.dispatchedAt) {
        await this.prisma.meetingRecordingJob.upsert({
          where: { recordingId_kind: { recordingId: id, kind: 'STOP' } },
          create: { recordingId: id, kind: 'STOP' },
          update: { state: 'PENDING', nextAttemptAt: new Date() },
        });
      }
    }

    return Boolean(changed.count);
  }

  async publish(id: string) {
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
      if (recording.status === 'FAILED') {
        await this.prisma.meetingRecordingJob.upsert({
          where: { recordingId_kind: { recordingId: id, kind: 'CLEANUP' } },
          create: { recordingId: id, kind: 'CLEANUP' },
          update: {
            state: 'PENDING',
            attempts: 0,
            nextAttemptAt: new Date(),
            leaseToken: null,
            leaseUntil: null,
          },
        });
      }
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

    return recording;
  }

  async notify(recording: MeetingRecording) {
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
