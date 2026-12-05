import { IndependentAuthentication } from "../../common/decorators/http-authentication.decorator";
import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  UnauthorizedException,
  Param,
  Query,
  Headers,
  HttpCode,
  HttpStatus,
  BadRequestException,
  NotFoundException,
} from "@nestjs/common";
import { isServiceKeyValid } from "../../common/service-key";
import { NotificationService } from "./notification.service";
import { ProjectInvitationEmailService } from "./project-invitation-email.service";
import {
  INVITATION_EMAIL,
  InvitationEmailOutcome,
} from "./constants/invitation-email.constants";
import { SendProjectInvitationEmailDto } from "./dtos/send-project-invitation-email.dto";
import { CreateNotificationDto } from "./dtos/create-notification.dto";
import { PushService } from "./push.service";
import { SaveSubscriptionDto } from "./dtos/save-subscription.dto";
import { ResolveProjectInvitationDto } from "./dtos/resolve-project-invitation.dto";
import { isNotificationCategory } from "./types/notification.types";
import type {
  NotificationDateRange,
  NotificationCategory,
} from "./types/notification.types";

@Controller("api/notifications")
export class NotificationController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly invitationEmails: ProjectInvitationEmailService,
    private readonly pushService: PushService,
  ) {}

  @IndependentAuthentication()
  @Post("project-invitations/email")
  async sendProjectInvitationEmail(
    @Headers("x-internal-service-key") serviceKey: string,
    @Body() dto: SendProjectInvitationEmailDto,
  ) {
    const expectedKey = process.env.PROJECT_TO_NOTIFICATION_KEY;

    if (!isServiceKeyValid(serviceKey, expectedKey)) {
      throw new UnauthorizedException("Invalid internal service key");
    }

    const outcome = await this.invitationEmails.deliver(dto);
    const sent = outcome === InvitationEmailOutcome.SENT;

    return {
      message: sent ? INVITATION_EMAIL.SENT : INVITATION_EMAIL.ALREADY_HANDLED,
      data: { sent, outcome, invitationId: dto.invitationId },
    };
  }

  @IndependentAuthentication()
  @Post("internal")
  async createInternalNotification(
    @Headers("x-internal-service-key") serviceKey: string,
    @Body() dto: CreateNotificationDto,
  ) {
    const expectedKey = process.env.PROJECT_TO_NOTIFICATION_KEY;
    if (!isServiceKeyValid(serviceKey, expectedKey)) {
      throw new UnauthorizedException("Invalid internal service key");
    }
    const notification = await this.notificationService.createNotification(dto);
    return { message: "Notification created successfully", data: notification };
  }

  @IndependentAuthentication()
  @Patch("internal/project-invitations/:invitationId")
  async resolveProjectInvitation(
    @Headers("x-internal-service-key") serviceKey: string,
    @Param("invitationId") invitationId: string,
    @Body() dto: ResolveProjectInvitationDto,
  ) {
    const expectedKey = process.env.PROJECT_TO_NOTIFICATION_KEY;
    if (!isServiceKeyValid(serviceKey, expectedKey)) {
      throw new UnauthorizedException("Invalid internal service key");
    }
    const notification =
      await this.notificationService.resolveProjectInvitation(
        invitationId,
        dto.recipientId,
        dto.status,
      );
    if (!notification) {
      throw new NotFoundException("Project invitation notification not found");
    }
    return {
      message: "Project invitation notification updated",
      data: notification,
    };
  }

  @Get()
  async getNotifications(
    @Headers("x-user-id") userId: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Query("isRead") isReadStr?: string,
    @Query("category") categoryStr?: string,
    @Query("fromDate") fromDateStr?: string,
    @Query("toDate") toDateStr?: string,
  ) {
    if (!userId) {
      throw new BadRequestException("Missing User Context Header");
    }

    const parsedPage = page ? parseInt(page, 10) : 1;
    const parsedLimit = limit ? parseInt(limit, 10) : 10;
    const pageNum =
      Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const limitNum =
      Number.isInteger(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, 50)
        : 10;
    const category = isNotificationCategory(categoryStr) ? categoryStr : "ALL";

    let isRead: boolean | undefined = undefined;
    if (isReadStr === "true") isRead = true;
    if (isReadStr === "false") isRead = false;
    const dateRange = this.parseDateRange(fromDateStr, toDateStr);

    const result = await this.notificationService.getNotifications(
      userId,
      pageNum,
      limitNum,
      isRead,
      category,
      dateRange,
    );
    const totalPages = Math.max(1, Math.ceil(result.total / limitNum));

    return {
      message: "Notifications retrieved successfully",
      data: result.list,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total: result.total,
        totalPages,
        unreadCount: result.unreadCount,
        categoryUnreadCount: result.categoryUnreadCount,
        unreadCountsByCategory: result.unreadCountsByCategory,
      },
    };
  }

  @Get("unread-count")
  async getUnreadCount(@Headers("x-user-id") userId: string) {
    if (!userId) {
      throw new BadRequestException("Missing User Context Header");
    }

    const unreadCount = await this.notificationService.getUnreadCount(userId);
    return {
      message: "Unread notification count retrieved successfully",
      data: { unreadCount },
    };
  }

  @Patch(":id/read")
  async markAsRead(
    @Headers("x-user-id") userId: string,
    @Param("id") notificationId: string,
  ) {
    if (!userId) {
      throw new BadRequestException("Missing User Context Header");
    }

    const notification = await this.notificationService.markAsRead(
      notificationId,
      userId,
    );

    if (!notification) {
      throw new NotFoundException("Notification not found");
    }

    return {
      message: "Marked as read successfully",
      data: notification,
    };
  }

  @Put("read-all")
  async markAllAsRead(@Headers("x-user-id") userId: string) {
    if (!userId) {
      throw new BadRequestException("Missing User Context Header");
    }

    const count = await this.notificationService.markAllAsRead(userId);
    return {
      message: "Marked all as read successfully",
      data: { modifiedCount: count },
    };
  }

  @Delete()
  async deleteNotifications(
    @Headers("x-user-id") userId: string,
    @Query("category") categoryStr?: string,
    @Query("isRead") isReadStr?: string,
    @Query("fromDate") fromDateStr?: string,
    @Query("toDate") toDateStr?: string,
  ) {
    if (!userId) {
      throw new BadRequestException("Missing User Context Header");
    }

    const category: NotificationCategory = isNotificationCategory(categoryStr)
      ? categoryStr
      : "ALL";
    let isRead: boolean | undefined = undefined;
    if (isReadStr === "true") isRead = true;
    if (isReadStr === "false") isRead = false;
    const dateRange = this.parseDateRange(fromDateStr, toDateStr);
    const result = await this.notificationService.deleteNotifications(
      userId,
      category,
      { isRead, dateRange },
    );

    return {
      message: "Notifications deleted successfully",
      data: result,
    };
  }

  private parseDateRange(
    fromDateStr?: string,
    toDateStr?: string,
  ): NotificationDateRange {
    const fromDate = this.parseDateQuery("fromDate", fromDateStr);
    const toDate = this.parseDateQuery("toDate", toDateStr);

    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException("fromDate must be before toDate");
    }

    return { fromDate, toDate };
  }

  private parseDateQuery(
    fieldName: "fromDate" | "toDate",
    value?: string,
  ): Date | undefined {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`${fieldName} must be a valid ISO date`);
    }
    return date;
  }

  @Delete(":id")
  async deleteNotification(
    @Headers("x-user-id") userId: string,
    @Param("id") notificationId: string,
  ) {
    if (!userId) {
      throw new BadRequestException("Missing User Context Header");
    }

    const success = await this.notificationService.deleteNotification(
      notificationId,
      userId,
    );

    if (!success) {
      throw new NotFoundException("Notification not found");
    }

    return {
      message: "Notification deleted successfully",
      data: { success },
    };
  }

  @Get("push/vapid-public-key")
  getVapidPublicKey() {
    const publicKey = this.pushService.getPublicKey();
    return {
      message: "VAPID public key retrieved successfully",
      data: { publicKey },
    };
  }

  @Post("push/subscribe")
  @HttpCode(HttpStatus.OK)
  async subscribe(
    @Headers("x-user-id") userId: string,
    @Body() saveSubscriptionDto: SaveSubscriptionDto,
  ) {
    if (!userId) {
      throw new BadRequestException("Missing User Context Header");
    }

    const subscription = await this.notificationService.saveSubscription(
      userId,
      saveSubscriptionDto,
    );

    return {
      message: "Push notification subscription registered successfully",
      data: subscription,
    };
  }

  @Post("push/unsubscribe")
  @HttpCode(HttpStatus.OK)
  async unsubscribe(
    @Headers("x-user-id") userId: string,
    @Body("endpoint") endpoint: string,
  ) {
    if (!userId) {
      throw new BadRequestException("Missing User Context Header");
    }
    if (!endpoint) {
      throw new BadRequestException("Missing endpoint in request body");
    }

    const success = await this.notificationService.unsubscribe(
      userId,
      endpoint,
    );

    return {
      message: "Push notification subscription removed successfully",
      data: { success },
    };
  }
}
