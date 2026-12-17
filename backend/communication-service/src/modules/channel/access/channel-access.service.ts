import { authorizeProject } from '../../../common/auth/project-authorization';
import { ChannelVisibility } from '@prisma/client';
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { CHANNEL_ERROR_MESSAGES } from '../types/channel.enums';

@Injectable()
export class ChannelAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async assertPrivateAccess(channelId: string, userId?: string) {
    const channel = await this.prisma.channel.findUnique({
      where: { id: channelId },
      select: {
        visibility: true,
        spaceId: true,
        space: { select: { projectId: true } },
      },
    });
    if (!channel)
      throw new NotFoundException(CHANNEL_ERROR_MESSAGES.PRIVATE_ACCESS_DENIED);
    if (channel.space.projectId)
      await authorizeProject(userId, channel.space.projectId);
    if (channel.visibility !== ChannelVisibility.PRIVATE) {
      const spaceMembership =
        userId &&
        (await this.prisma.spaceMember.findUnique({
          where: { spaceId_userId: { spaceId: channel.spaceId, userId } },
          select: { id: true },
        }));
      if (!spaceMembership)
        throw new NotFoundException(
          CHANNEL_ERROR_MESSAGES.PRIVATE_ACCESS_DENIED,
        );

      return;
    }
    const membership =
      userId &&
      (await this.prisma.channelMember.findFirst({
        where: {
          channelId,
          userId,
          channel: { space: { members: { some: { userId } } } },
        },
        select: { id: true },
      }));
    if (!membership)
      throw new NotFoundException(CHANNEL_ERROR_MESSAGES.PRIVATE_ACCESS_DENIED);
  }

  async filterAuthorizedUserIds(
    channelId: string,
    userIds: string[],
  ): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();

    const channel = await this.prisma.channel.findUnique({
      where: { id: channelId },
      select: {
        visibility: true,
        spaceId: true,
        space: { select: { projectId: true } },
      },
    });
    if (!channel) return new Set();

    const spaceMembers = await this.prisma.spaceMember.findMany({
      where: { spaceId: channel.spaceId, userId: { in: userIds } },
      select: { userId: true },
    });
    let candidateIds = spaceMembers.map((member) => member.userId);
    if (candidateIds.length === 0) return new Set();

    if (channel.visibility === ChannelVisibility.PRIVATE) {
      const channelMembers = await this.prisma.channelMember.findMany({
        where: { channelId, userId: { in: candidateIds } },
        select: { userId: true },
      });
      candidateIds = channelMembers.map((member) => member.userId);
      if (candidateIds.length === 0) return new Set();
    }

    const projectId = channel.space.projectId;
    if (projectId) {
      const projectAuthorized = await Promise.all(
        candidateIds.map(async (uid) => {
          try {
            await authorizeProject(uid, projectId);

            return uid;
          } catch {
            return null;
          }
        }),
      );
      candidateIds = projectAuthorized.filter(
        (uid): uid is string => uid !== null,
      );
    }

    return new Set(candidateIds);
  }
}
