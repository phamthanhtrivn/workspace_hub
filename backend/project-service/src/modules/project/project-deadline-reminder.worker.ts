import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { RuntimeConfigService } from "../../common/config/runtime-config.service";
import { KAFKA_EVENTS } from "../../common/constants/kafka.constants";
import { PrismaService } from "../../common/prisma/prisma.service";
import { projectNotificationIdentity } from "../../common/utils/project-notification.util";
import { NotificationOutboxService } from "../notification-outbox/notification-outbox.service";
import {
  PROJECT_DUE_SOON_WINDOW_DAYS,
  toHoChiMinhDateStart,
} from "./project.constants";
import { ProjectStatus } from "./project.enums";

const MS_PER_DAY = 24 * 60 * 60 * 1_000;

@Injectable()
export class ProjectDeadlineReminderWorker
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ProjectDeadlineReminderWorker.name);
  private timer?: NodeJS.Timeout;
  private isRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: NotificationOutboxService,
    private readonly config: RuntimeConfigService,
  ) {}

  onModuleInit(): void {
    void this.runCycle().catch((error: unknown) => this.logError(error));
    this.timer = setInterval(() => {
      void this.runCycle().catch((error: unknown) => this.logError(error));
    }, this.config.projectDeadlineReminderIntervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runCycle(): Promise<number> {
    if (this.isRunning) return 0;
    this.isRunning = true;
    try {
      return await this.processDueSoonProjects();
    } finally {
      this.isRunning = false;
    }
  }

  async processDueSoonProjects(now: Date = new Date()): Promise<number> {
    const todayStart = toHoChiMinhDateStart(now);
    const windowEnd = new Date(
      todayStart.getTime() +
        (PROJECT_DUE_SOON_WINDOW_DAYS + 1) * MS_PER_DAY -
        1,
    );

    const candidates = await this.prisma.project.findMany({
      where: {
        archived: false,
        status: { in: [ProjectStatus.ACTIVE, ProjectStatus.ON_HOLD] },
        dueDate: { gte: todayStart, lte: windowEnd },
      },
      select: {
        id: true,
        name: true,
        icon: true,
        color: true,
        ownerId: true,
        status: true,
        archived: true,
        dueDate: true,
        dueSoonNotifiedForDate: true,
      },
    });

    let notifiedCount = 0;
    for (const project of candidates) {
      if (
        project.archived ||
        (project.status !== ProjectStatus.ACTIVE &&
          project.status !== ProjectStatus.ON_HOLD) ||
        !project.dueDate
      ) {
        continue;
      }

      const dueStart = toHoChiMinhDateStart(project.dueDate);
      if (dueStart < todayStart || dueStart > windowEnd) {
        continue;
      }

      if (
        project.dueSoonNotifiedForDate &&
        project.dueSoonNotifiedForDate.getTime() === project.dueDate.getTime()
      ) {
        continue;
      }

      const daysRemaining = Math.max(
        0,
        Math.round((dueStart.getTime() - todayStart.getTime()) / MS_PER_DAY),
      );
      const dueDate = project.dueDate;

      const sent = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.project.updateMany({
          where: {
            id: project.id,
            dueDate,
            OR: [
              { dueSoonNotifiedForDate: null },
              { dueSoonNotifiedForDate: { not: dueDate } },
            ],
          },
          data: { dueSoonNotifiedForDate: dueDate },
        });
        if (claimed.count !== 1) {
          return false;
        }

        const dayLabel =
          daysRemaining === 0
            ? "today"
            : daysRemaining === 1
              ? "in 1 day"
              : `in ${daysRemaining} days`;

        await this.outbox.enqueueNotification(
          {
            recipientId: project.ownerId,
            type: KAFKA_EVENTS.NOTIFICATION.PROJECT_DUE_SOON,
            title: `Project "${project.name}" is due soon`,
            content: `Project "${project.name}" ends ${dayLabel}.`,
            link: `/projects/${project.id}`,
            metadata: {
              ...projectNotificationIdentity(project),
              dueDate: dueDate.toISOString(),
              daysRemaining,
            },
          },
          tx,
        );
        return true;
      });

      if (sent) {
        notifiedCount += 1;
      }
    }

    return notifiedCount;
  }

  private logError(error: unknown): void {
    this.logger.error(
      error instanceof Error ? error.message : String(error),
      error instanceof Error ? error.stack : undefined,
    );
  }
}
