import { ChatEvent } from '../chat/chat-socket.events';
import { ChannelAccessService } from '../../channel/access/channel-access.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { emitWithActiveSessions } from '../../../common/auth/socket-session';
import { Injectable } from '@nestjs/common';
import { Server } from 'socket.io';
import { SocketRoomService } from './socket-room.service';
import { MeetingEvent } from '../meeting/meeting-socket.events';
import { MeetingParticipantStatus, MeetingStatus } from '@prisma/client';

const MEMBERSHIP_REMOVAL_EVENTS: ReadonlySet<string> = new Set([
  ChatEvent.MEMBER_KICKED,
  ChatEvent.MEMBER_LEFT,
]);
const MEETING_END_EVENTS: ReadonlySet<string> = new Set([
  MeetingEvent.ENDED,
  MeetingEvent.STATUS_UPDATED,
]);
const MEETING_DEPARTURE_STATUSES: ReadonlyMap<
  string,
  MeetingParticipantStatus
> = new Map([
  [MeetingEvent.PARTICIPANT_REMOVED, MeetingParticipantStatus.REMOVED],
  [MeetingEvent.PARTICIPANT_LEFT, MeetingParticipantStatus.LEFT],
]);

@Injectable()
export class SocketEventEmitter {
  private server?: Server;

  constructor(
    private readonly socketRoomService: SocketRoomService,
    private readonly access: ChannelAccessService,
    private readonly prisma: PrismaService,
  ) {}

  bindServer(server: Server): void {
    this.server = server;
  }

  emitToRooms<TPayload>(
    rooms: string | string[],
    event: string,
    payload: TPayload,
    meetingId?: string,
  ): void {
    const context = payload as Record<string, unknown>;
    const removal = MEMBERSHIP_REMOVAL_EVENTS.has(event);
    void emitWithActiveSessions(this.server, rooms, event, payload, {
      authorizeBatch: async (userIds: string[]) => {
        let allowedIds = new Set<string>(userIds);
        if (meetingId) {
          allowedIds = await this.authorizeMeetingParticipants(
            meetingId,
            event,
            context,
            [...allowedIds],
          );
          if (allowedIds.size === 0) return allowedIds;
        }
        if (removal) return allowedIds;
        if (typeof context.channelId === 'string') {
          allowedIds = await this.access.filterAuthorizedUserIds(
            context.channelId,
            [...allowedIds],
          );
          if (allowedIds.size === 0) return allowedIds;
        }
        if (typeof context.conversationId === 'string') {
          allowedIds = await this.authorizeConversationParticipants(
            context.conversationId,
            [...allowedIds],
          );
        }

        return allowedIds;
      },
    }).catch(() => undefined);
  }

  private async authorizeMeetingParticipants(
    meetingId: string,
    event: string,
    context: Record<string, unknown>,
    userIds: string[],
  ): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const participants = await this.prisma.meetingParticipant.findMany({
      where: { meetingId, userId: { in: userIds } },
      select: {
        userId: true,
        status: true,
        joinedAt: true,
        meeting: { select: { status: true } },
      },
    });
    // End is emitted after the transaction marks joined participants as LEFT.
    const ended = MEETING_END_EVENTS.has(event);
    const departureStatus = MEETING_DEPARTURE_STATUSES.get(event);
    const allowed = new Set<string>();
    for (const participant of participants) {
      const departedAtEnd =
        ended &&
        participant.status === MeetingParticipantStatus.LEFT &&
        Boolean(participant.joinedAt) &&
        participant.meeting.status === MeetingStatus.ENDED;
      const ownDeparture =
        Boolean(departureStatus) &&
        context.userId === participant.userId &&
        participant.status === departureStatus;
      if (
        participant.status === MeetingParticipantStatus.JOINED ||
        departedAtEnd ||
        ownDeparture
      ) {
        allowed.add(participant.userId);
      }
    }

    return allowed;
  }

  private async authorizeConversationParticipants(
    conversationId: string,
    userIds: string[],
  ): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const participants =
      await this.prisma.directConversationParticipant.findMany({
        where: { conversationId, userId: { in: userIds } },
        select: { userId: true },
      });

    return new Set(participants.map((participant) => participant.userId));
  }

  emitToUser<TPayload>(userId: string, event: string, payload: TPayload): void {
    this.emitToRooms(this.socketRoomService.user(userId), event, payload);
  }

  leaveRoom(room: string): void {
    this.server?.in(room).socketsLeave(room);
  }

  removeUserFromRoom(userId: string, room: string): void {
    this.server
      ?.in([userId, this.socketRoomService.user(userId)])
      .socketsLeave(room);
  }

  getServer(): Server | undefined {
    return this.server;
  }
}
