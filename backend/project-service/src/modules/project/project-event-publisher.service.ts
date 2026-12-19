import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../../common/prisma/prisma.service";
import { ProjectAccessService } from "./project-access.service";
import { ProjectMemberStatus } from "./project.enums";
import { InternalDocumentEventDto } from "./dto/internal-document-event.dto";
import { InternalProjectSpaceEventDto } from "./dto/internal-project-space-event.dto";
import { ProjectSocketPublisher } from "../socket/project-socket.publisher";

@Injectable()
export class ProjectEventPublisher {
  private readonly logger = new Logger(ProjectEventPublisher.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly socketPublisher: ProjectSocketPublisher,
  ) {}

  private async touchMemberActivity(
    projectId: string,
    actorId: string | undefined,
    occurredAt: Date,
  ) {
    if (!actorId) return;
    try {
      await this.prisma.projectMember.updateMany({
        where: {
          projectId,
          userId: actorId,
          status: ProjectMemberStatus.ACTIVE,
        },
        data: { lastActivityAt: occurredAt },
      });
    } catch (error) {
      this.logger.warn(
        `Failed to update member lastActivityAt for project=${projectId} user=${actorId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async publishDocumentEvent(projectId: string, dto: InternalDocumentEventDto) {
    await this.access.findProject(projectId);
    const now = new Date();
    await this.touchMemberActivity(projectId, dto.actorId, now);
    const event = {
      projectId,
      resource: "DOCUMENT" as const,
      action: dto.action,
      actorId: dto.actorId,
      entityId: dto.entityId,
      data: {
        ...(dto.data ?? {}),
        parentFolderId: dto.parentFolderId ?? null,
      },
      occurredAt: now.toISOString(),
    };
    this.socketPublisher.publish(event);
    return event;
  }

  async publishProjectSpaceEvent(
    projectId: string,
    dto: InternalProjectSpaceEventDto,
  ) {
    await this.access.findProject(projectId);
    const now = new Date();
    await this.touchMemberActivity(projectId, dto.actorId, now);
    const spaceId = dto.spaceId ?? dto.entityId ?? null;
    const event = {
      projectId,
      resource: "PROJECT_SPACE" as const,
      action: dto.action,
      actorId: dto.actorId,
      entityId: dto.entityId ?? dto.spaceId ?? undefined,
      data: {
        exists: dto.exists ?? dto.action !== "DELETED",
        spaceId,
        channelId: dto.channelId ?? null,
      },
      occurredAt: now.toISOString(),
    };
    this.socketPublisher.publish(event);
    return event;
  }
}
