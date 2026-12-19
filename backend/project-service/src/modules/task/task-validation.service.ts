import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { TaskStatus } from "../project/project.enums";
import {
  formatHoChiMinhDateKey,
  PROJECT_DATE_MESSAGES,
} from "../project/project.constants";
import { PrismaService } from "../../common/prisma/prisma.service";
import { assertTaskEditable } from "./task-edit.guard";

const PARENT_SUBTASK_DEPENDENCY_ERROR =
  "A task cannot depend on its parent or subtask.";

const COMPLETE_SUBTASKS_BEFORE_DONE_ERROR =
  "Complete all subtasks before marking this task as done.";

export const TASK_MIN_DURATION_MS = 60 * 60 * 1000;
export const TASK_MIN_DURATION_ERROR =
  "Due date must be at least 1 hour after start date";

@Injectable()
export class TaskValidationService {
  constructor(private readonly prisma: PrismaService) {}
  async validateParent(
    projectId: string,
    parentTaskId?: string,
    currentTaskId?: string,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    if (!parentTaskId) return;
    if (parentTaskId === currentTaskId)
      throw new ConflictException("A task cannot be its own parent");

    const parent = await database.task.findFirst({
      where: { id: parentTaskId, projectId, deletedAt: null },
      select: {
        parentTaskId: true,
        status: true,
      },
    });
    if (!parent)
      throw new NotFoundException("Parent task not found in this project");
    assertTaskEditable(parent.status);
    if (parent.parentTaskId)
      throw new ConflictException("Only top-level tasks can be parents");
    if (
      currentTaskId &&
      (await database.task.count({
        where: { parentTaskId: currentTaskId, deletedAt: null },
      }))
    ) {
      throw new ConflictException(
        "A task with children cannot become a subtask",
      );
    }
    if (currentTaskId) {
      const dependencyCount = await database.taskDependency.count({
        where: {
          projectId,
          OR: [
            {
              predecessorTaskId: currentTaskId,
              successorTaskId: parentTaskId,
            },
            {
              predecessorTaskId: parentTaskId,
              successorTaskId: currentTaskId,
            },
          ],
        },
      });
      if (dependencyCount > 0) {
        throw new ConflictException(PARENT_SUBTASK_DEPENDENCY_ERROR);
      }
    }
  }

  async assertCanCompleteTaskWithSubtasks(
    taskId: string,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const openSubtasks = await database.task.count({
      where: {
        parentTaskId: taskId,
        deletedAt: null,
        status: { notIn: [TaskStatus.DONE, TaskStatus.CANCELLED] },
      },
    });
    if (openSubtasks > 0) {
      throw new ConflictException(COMPLETE_SUBTASKS_BEFORE_DONE_ERROR);
    }
  }

  async requireActiveMember(projectId: string, userId: string): Promise<void> {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { status: true },
    });
    if (!member || member.status !== "ACTIVE") {
      throw new BadRequestException(
        "Assignee must be an active project member",
      );
    }
  }

  toDate(value?: string | null): Date | null | undefined {
    if (value && value.includes("T") && !/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
      throw new BadRequestException(
        "Task timestamps must include a timezone offset",
      );
    }
    return value == null ? value : new Date(value);
  }

  validateDateRange(
    startDate?: Date | null,
    dueDate?: Date | null,
    allDay = false,
    enforceMinDuration = true,
  ): void {
    if (!startDate || !dueDate) return;
    if (startDate > dueDate) {
      throw new ConflictException("Start date cannot be after due date");
    }
    if (
      enforceMinDuration &&
      !allDay &&
      dueDate.getTime() - startDate.getTime() < TASK_MIN_DURATION_MS
    ) {
      throw new BadRequestException(TASK_MIN_DURATION_ERROR);
    }
  }

  validateWithinProjectDates(
    project: { startDate?: Date | null; dueDate?: Date | null } | null,
    startDate?: Date | null,
    dueDate?: Date | null,
  ): void {
    if (!project) return;
    const projectStartKey = project.startDate
      ? formatHoChiMinhDateKey(project.startDate)
      : null;
    const projectEndKey = project.dueDate
      ? formatHoChiMinhDateKey(project.dueDate)
      : null;

    const taskStartKey = startDate ? formatHoChiMinhDateKey(startDate) : null;
    const taskDueKey = dueDate ? formatHoChiMinhDateKey(dueDate) : null;

    if (projectStartKey) {
      if (
        (taskStartKey && taskStartKey < projectStartKey) ||
        (taskDueKey && taskDueKey < projectStartKey)
      ) {
        throw new BadRequestException(
          PROJECT_DATE_MESSAGES.taskBeforeProjectStart,
        );
      }
    }

    if (projectEndKey) {
      if (
        (taskStartKey && taskStartKey > projectEndKey) ||
        (taskDueKey && taskDueKey > projectEndKey)
      ) {
        throw new BadRequestException(
          PROJECT_DATE_MESSAGES.taskAfterProjectEnd,
        );
      }
    }
  }
}
