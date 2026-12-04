import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CreateCommentDto } from './dto/create-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';
import { ProjectAccessService } from '../project/project-access.service';
import { toCommentResponse } from '../project/project.mapper';
import { ActivityService } from '../activity/activity.service';
import { assertTaskEditable } from '../task/task-edit.guard';
import { rethrowWriteConflict } from '../../common/prisma/prisma-errors';
import { paginate, PaginationQueryDto } from '../../common/utils/pagination';
import { UserProfileSnapshotService } from '../user-profile-snapshot/user-profile-snapshot.service';

@Injectable()
export class CommentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly activities: ActivityService,
    private readonly userProfiles: UserProfileSnapshotService,
  ) {}

  async findAll(userId: string, taskId: string, query: PaginationQueryDto) {
    const task = await this.findTask(taskId);
    await this.access.requireReadAccess(userId, task.projectId);
    const [total, comments] = await this.prisma.$transaction([
      this.prisma.taskComment.count({ where: { taskId } }),
      this.prisma.taskComment.findMany({
        where: { taskId },
        orderBy: { createdAt: 'asc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    const authorIds = comments.map((c) => c.authorId);
    const profiles = await this.userProfiles.getProfilesByUserIds(authorIds);

    return paginate(
      comments.map((c) => toCommentResponse(c, profiles.get(c.authorId))),
      total,
      query,
    );
  }

  async create(userId: string, taskId: string, dto: CreateCommentDto) {
    const task = await this.findTask(taskId);
    await this.requireWriteAccess(userId, task.projectId);
    assertTaskEditable(task.status);
    const now = new Date();
    const comment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.taskComment.create({
        data: {
          id: crypto.randomUUID(),
          taskId,
          authorId: userId,
          content: dto.content.trim(),
          edited: false,
          createdAt: now,
          updatedAt: now,
        },
      });
      await this.activities.record(
        taskId,
        userId,
        'comment_created',
        null,
        created.content,
        tx,
        { commentId: created.id },
      );
      return created;
    });

    const profile = await this.userProfiles.getProfileByUserId(userId);
    return toCommentResponse(comment, profile);
  }

  async update(userId: string, commentId: string, dto: UpdateCommentDto) {
    const comment = await this.findComment(commentId);
    const task = await this.findTask(comment.taskId);
    await this.requireCanManage(userId, task.projectId, comment.authorId);
    assertTaskEditable(task.status);
    let updated;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        const result = await tx.taskComment.update({
          where: { id: commentId, version: comment.version },
          data: {
            content: dto.content.trim(),
            edited: true,
            updatedAt: new Date(),
            version: { increment: 1 },
          },
        });
        await this.activities.record(
          comment.taskId,
          userId,
          'comment_updated',
          comment.content,
          result.content,
          tx,
          { commentId: result.id },
        );
        return result;
      });
    } catch (error) {
      rethrowWriteConflict(error, 'Comment was changed by another request');
    }

    const profile = await this.userProfiles.getProfileByUserId(updated.authorId);
    return toCommentResponse(updated, profile);
  }

  async delete(userId: string, commentId: string): Promise<void> {
    const comment = await this.findComment(commentId);
    const task = await this.findTask(comment.taskId);
    await this.requireCanManage(userId, task.projectId, comment.authorId);
    assertTaskEditable(task.status);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.taskComment.delete({
          where: { id: commentId, version: comment.version },
        });
        await this.activities.record(
          comment.taskId,
          userId,
          'comment_deleted',
          comment.content,
          null,
          tx,
        );
      });
    } catch (error) {
      rethrowWriteConflict(error, 'Comment was changed by another request');
    }
  }

  private async requireWriteAccess(
    userId: string,
    projectId: string,
  ): Promise<void> {
    await this.access.requireWriteAccess(userId, projectId);
  }

  private async requireCanManage(
    userId: string,
    projectId: string,
    authorId: string,
  ): Promise<void> {
    await this.requireWriteAccess(userId, projectId);
    if (userId === authorId) return;
    const project = await this.access.findProject(projectId);
    if (project.ownerId === userId) return;
    throw new ForbiddenException('You cannot manage this comment');
  }

  private async findTask(taskId: string) {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, deletedAt: null },
    });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  private async findComment(commentId: string) {
    const comment = await this.prisma.taskComment.findUnique({
      where: { id: commentId },
    });
    if (!comment) throw new NotFoundException('Comment not found');
    return comment;
  }
}
