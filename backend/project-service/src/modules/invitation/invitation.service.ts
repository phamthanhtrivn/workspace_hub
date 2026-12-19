import { enqueueProjectAccessSync } from "../project/project-access-sync";
import {
  ConflictException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from "@nestjs/common";
import {
  InvitationStatus,
  ProjectMemberStatus,
  ProjectRole,
} from "../project/project.enums";
import { PrismaService } from "../../common/prisma/prisma.service";
import { CreateInvitationDto } from "./dto/create-invitation.dto";
import { ProjectAccessService } from "../project/project-access.service";
import { toInvitationResponse } from "../project/project.mapper";
import { isUniqueConstraintError } from "../../common/prisma/prisma-errors";
import { NotificationOutboxService } from "../notification-outbox/notification-outbox.service";
import { defaultMemberPermissions } from "../member/member-permissions";
import { UserProfileSnapshotService } from "../user-profile-snapshot/user-profile-snapshot.service";
import { ProjectService } from "../project/project.service";
import { KAFKA_EVENTS } from "../../common/constants/kafka.constants";
import { buildInvitationResponseNotification } from '../../common/utils/project-notification.util';
import {
  resolveProfilesForItem,
  resolveProfilesForItems,
} from "../../common/utils/profile-mapper.util";

const EXPIRY_DAYS = 7;

@Injectable()
export class InvitationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly notifications: NotificationOutboxService,
    private readonly userProfiles: UserProfileSnapshotService,
    private readonly projects: ProjectService,
  ) {}

  async create(userId: string, projectId: string, dto: CreateInvitationDto) {
    await this.access.requireCanInvite(userId, projectId);
    if (userId === dto.invitedUserId) {
      throw new ConflictException("You cannot invite yourself");
    }
    if (await this.access.isActiveMember(projectId, dto.invitedUserId)) {
      throw new ConflictException("User is already a project member");
    }

    const pending = await this.prisma.projectInvitation.findFirst({
      where: {
        projectId,
        invitedUserId: dto.invitedUserId,
        status: InvitationStatus.PENDING,
      },
    });
    if (pending) {
      throw new ConflictException(
        "A pending invitation already exists for this user",
      );
    }

    const now = new Date();
    let invitation;
    try {
      invitation = await this.prisma.$transaction(async (tx) => {
        const created = await tx.projectInvitation.create({
          data: {
            id: crypto.randomUUID(),
            projectId,
            invitedUserId: dto.invitedUserId,
            invitedBy: userId,
            status: InvitationStatus.PENDING,
            createdAt: now,
            expiresAt: new Date(
              now.getTime() + EXPIRY_DAYS * 24 * 60 * 60 * 1000,
            ),
          },
          include: {
            project: { select: { name: true, icon: true, color: true } },
          },
        });
        await this.notifications.enqueueInvitationEmail(
          {
            invitationId: created.id,
            projectName: created.project.name,
            invitedUserId: dto.invitedUserId,
            inviterId: userId,
            expiresAt: created.expiresAt,
          },
          tx,
        );
        await this.notifications.enqueueNotification(
          {
            recipientId: dto.invitedUserId,
            senderId: userId,
            type: KAFKA_EVENTS.NOTIFICATION.PROJECT_INVITATION,
            title: "Lời mời tham gia dự án",
            content: `Bạn được mời tham gia dự án ${created.project.name}`,
            metadata: {
              invitationId: created.id,
              projectId,
              projectName: created.project.name,
              projectIcon: created.project.icon,
              projectColor: created.project.color,
              status: InvitationStatus.PENDING,
              expiresAt: created.expiresAt?.toISOString() ?? null,
            },
          },
          tx,
        );
        return created;
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException(
          "A pending invitation already exists for this user",
        );
      }
      throw error;
    }

    const profiles = await resolveProfilesForItem(
      this.userProfiles,
      invitation,
      (inv) => [inv.invitedUserId, inv.invitedBy],
    );
    return toInvitationResponse(invitation, profiles);
  }

  async findPending(userId: string) {
    const now = new Date();
    await this.prisma.projectInvitation.updateMany({
      where: {
        invitedUserId: userId,
        status: InvitationStatus.PENDING,
        expiresAt: { lt: now },
      },
      data: { status: InvitationStatus.EXPIRED, respondedAt: now },
    });
    const invitations = await this.prisma.projectInvitation.findMany({
      where: { invitedUserId: userId, status: InvitationStatus.PENDING },
      include: { project: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    });
    const profiles = await resolveProfilesForItems(
      this.userProfiles,
      invitations,
      (inv) => [inv.invitedUserId, inv.invitedBy],
    );
    return invitations.map((invitation) =>
      toInvitationResponse(invitation, profiles),
    );
  }

  async findProjectPending(userId: string, projectId: string) {
    await this.access.requireCanInvite(userId, projectId);
    const now = new Date();
    await this.prisma.projectInvitation.updateMany({
      where: {
        projectId,
        status: InvitationStatus.PENDING,
        expiresAt: { lt: now },
      },
      data: { status: InvitationStatus.EXPIRED, respondedAt: now },
    });
    const invitations = await this.prisma.projectInvitation.findMany({
      where: { projectId, status: InvitationStatus.PENDING },
      include: { project: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    });
    const profiles = await resolveProfilesForItems(
      this.userProfiles,
      invitations,
      (inv) => [inv.invitedUserId, inv.invitedBy],
    );
    return invitations.map((invitation) =>
      toInvitationResponse(invitation, profiles),
    );
  }

  async resend(userId: string, projectId: string, invitationId: string) {
    await this.access.requireCanInvite(userId, projectId);
    const invitation = await this.prisma.projectInvitation.findFirst({
      where: { id: invitationId, projectId },
      include: { project: { select: { name: true } } },
    });
    if (!invitation) throw new NotFoundException("Invitation not found");
    await this.ensurePendingAndPersistExpiry(
      invitation.id,
      invitation.status,
      invitation.expiresAt,
    );
    if (await this.access.isActiveMember(projectId, invitation.invitedUserId)) {
      throw new ConflictException("User is already a project member");
    }

    const now = new Date();
    const resent = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.projectInvitation.updateMany({
        where: { id: invitationId, status: InvitationStatus.PENDING },
        data: { status: InvitationStatus.CANCELLED, respondedAt: now },
      });
      if (changed.count !== 1) {
        throw new ConflictException("Invitation has already been processed");
      }

      await this.notifications.enqueueProjectInvitationStatus(
        invitationId,
        invitation.invitedUserId,
        InvitationStatus.CANCELLED,
        tx,
      );

      const created = await tx.projectInvitation.create({
        data: {
          id: crypto.randomUUID(),
          projectId,
          invitedUserId: invitation.invitedUserId,
          invitedBy: userId,
          status: InvitationStatus.PENDING,
          createdAt: now,
          expiresAt: new Date(
            now.getTime() + EXPIRY_DAYS * 24 * 60 * 60 * 1000,
          ),
        },
        include: {
          project: { select: { name: true, icon: true, color: true } },
        },
      });

      await this.notifications.enqueueInvitationEmail(
        {
          invitationId: created.id,
          projectName: created.project.name,
          invitedUserId: created.invitedUserId,
          inviterId: userId,
          expiresAt: created.expiresAt,
        },
        tx,
      );
      await this.notifications.enqueueNotification(
        {
          recipientId: created.invitedUserId,
          senderId: userId,
          type: KAFKA_EVENTS.NOTIFICATION.PROJECT_INVITATION,
          title: "Lời mời tham gia dự án",
          content: `Bạn được mời tham gia dự án ${created.project.name}`,
          metadata: {
            invitationId: created.id,
            projectId,
            projectName: created.project.name,
            projectIcon: created.project.icon,
            projectColor: created.project.color,
            status: InvitationStatus.PENDING,
            expiresAt: created.expiresAt?.toISOString() ?? null,
          },
        },
        tx,
      );
      return created;
    });

    const profiles = await resolveProfilesForItem(
      this.userProfiles,
      resent,
      (inv) => [inv.invitedUserId, inv.invitedBy],
    );
    return toInvitationResponse(resent, profiles);
  }

  async accept(userId: string, invitationId: string) {
    const initial = await this.findInvitation(invitationId);
    this.requireInvitee(userId, initial.invitedUserId);
    await this.ensurePendingAndPersistExpiry(
      initial.id,
      initial.status,
      initial.expiresAt,
    );
    this.ensureProjectWritable(initial.project);

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const invitation = await tx.projectInvitation.findUnique({
        where: { id: invitationId },
        include: {
          project: {
            select: {
              name: true,
              icon: true,
              color: true,
              archived: true,
              status: true,
              setting: {
                select: {
                  allowMemberCreateTask: true,
                  allowMemberEditOwnTask: true,
                  allowMemberEditOthersTask: true,
                },
              },
            },
          },
        },
      });
      if (!invitation) throw new NotFoundException("Invitation not found");
      this.requireInvitee(userId, invitation.invitedUserId);
      this.ensurePending(invitation.status, invitation.expiresAt);
      this.ensureProjectWritable(invitation.project);
      const permissions = defaultMemberPermissions(invitation.project.setting);

      const claimed = await tx.projectInvitation.updateMany({
        where: { id: invitationId, status: InvitationStatus.PENDING },
        data: { status: InvitationStatus.ACCEPTED, respondedAt: now },
      });
      if (claimed.count !== 1)
        throw new ConflictException("Invitation has already been processed");

      const existing = await tx.projectMember.findUnique({
        where: {
          projectId_userId: {
            projectId: invitation.projectId,
            userId,
          },
        },
      });
      if (existing?.status === ProjectMemberStatus.ACTIVE) {
        throw new ConflictException("You are already a project member");
      }

      if (existing) {
        await tx.projectMember.update({
          where: { id: existing.id },
          data: {
            role: ProjectRole.MEMBER,
            status: ProjectMemberStatus.ACTIVE,
            ...permissions,
            leftAt: null,
            updatedAt: now,
            lastActivityAt: now,
          },
        });
      } else {
        await tx.projectMember.create({
          data: {
            id: crypto.randomUUID(),
            projectId: invitation.projectId,
            userId,
            role: ProjectRole.MEMBER,
            status: ProjectMemberStatus.ACTIVE,
            ...permissions,
            joinedAt: now,
            updatedAt: now,
            lastActivityAt: now,
          },
        });
      }

      await this.notifications.enqueueProjectInvitationStatus(
        invitationId,
        userId,
        InvitationStatus.ACCEPTED,
        tx,
      );
      await this.notifications.enqueueNotification(
        buildInvitationResponseNotification(invitation, InvitationStatus.ACCEPTED), tx,
      );

      await enqueueProjectAccessSync(tx, invitation.projectId);
      return tx.projectInvitation.findUniqueOrThrow({
        where: { id: invitationId },
        include: { project: { select: { name: true } } },
      });
    });



    const profiles = await resolveProfilesForItem(
      this.userProfiles,
      updated,
      (inv) => [inv.invitedUserId, inv.invitedBy],
    );
    return toInvitationResponse(updated, profiles);
  }

  async decline(userId: string, invitationId: string) {
    const invitation = await this.findInvitation(invitationId);
    this.requireInvitee(userId, invitation.invitedUserId);
    await this.ensurePendingAndPersistExpiry(
      invitation.id,
      invitation.status,
      invitation.expiresAt,
    );

    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.projectInvitation.updateMany({
        where: { id: invitationId, status: InvitationStatus.PENDING },
        data: { status: InvitationStatus.DECLINED, respondedAt: new Date() },
      });
      if (changed.count !== 1)
        throw new ConflictException("Invitation has already been processed");
      await this.notifications.enqueueProjectInvitationStatus(
        invitationId,
        userId,
        InvitationStatus.DECLINED,
        tx,
      );
      await this.notifications.enqueueNotification(
        buildInvitationResponseNotification(invitation, InvitationStatus.DECLINED), tx,
      );
    });
    const updated = await this.findInvitation(invitationId);
    const profiles = await resolveProfilesForItem(
      this.userProfiles,
      updated,
      (inv) => [inv.invitedUserId, inv.invitedBy],
    );
    return toInvitationResponse(updated, profiles);
  }

  async cancel(
    userId: string,
    projectId: string,
    invitationId: string,
  ): Promise<void> {
    await this.access.requireCanInvite(userId, projectId);
    const invitation = await this.prisma.projectInvitation.findFirst({
      where: { id: invitationId, projectId },
    });
    if (!invitation) throw new NotFoundException("Invitation not found");
    await this.ensurePendingAndPersistExpiry(
      invitation.id,
      invitation.status,
      invitation.expiresAt,
    );
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.projectInvitation.updateMany({
        where: { id: invitationId, status: InvitationStatus.PENDING },
        data: { status: InvitationStatus.CANCELLED, respondedAt: new Date() },
      });
      if (changed.count !== 1) {
        throw new ConflictException("Invitation has already been processed");
      }
      await this.notifications.enqueueProjectInvitationStatus(
        invitationId,
        invitation.invitedUserId,
        InvitationStatus.CANCELLED,
        tx,
      );
    });
  }

  private async findInvitation(id: string) {
    const invitation = await this.prisma.projectInvitation.findUnique({
      where: { id },
      include: {
        project: {
          select: {
            name: true,
            icon: true,
            color: true,
            archived: true,
            status: true,
            setting: {
              select: {
                allowMemberCreateTask: true,
                allowMemberEditOwnTask: true,
                allowMemberEditOthersTask: true,
              },
            },
          },
        },
      },
    });
    if (!invitation) throw new NotFoundException("Invitation not found");
    return invitation;
  }

  private ensureProjectWritable(project: {
    archived: boolean;
    status: string;
  }): void {
    if (project.archived || project.status === 'ARCHIVED') {
      throw new ConflictException('Archived projects are read-only');
    }
  }

  private requireInvitee(userId: string, invitedUserId: string): void {
    if (userId !== invitedUserId)
      throw new ForbiddenException("You cannot manage this invitation");
  }

  private ensurePending(status: string, expiresAt: Date | null): void {
    if (status !== InvitationStatus.PENDING)
      throw new ConflictException("Invitation has already been processed");
    if (expiresAt && expiresAt < new Date())
      throw new ConflictException("Invitation has expired");
  }

  private async ensurePendingAndPersistExpiry(
    invitationId: string,
    status: string,
    expiresAt: Date | null,
  ): Promise<void> {
    if (status !== InvitationStatus.PENDING) {
      throw new ConflictException("Invitation has already been processed");
    }
    const now = new Date();
    if (!expiresAt || expiresAt >= now) return;
    await this.prisma.projectInvitation.updateMany({
      where: { id: invitationId, status: InvitationStatus.PENDING },
      data: { status: InvitationStatus.EXPIRED, respondedAt: now },
    });
    throw new ConflictException("Invitation has expired");
  }
}
