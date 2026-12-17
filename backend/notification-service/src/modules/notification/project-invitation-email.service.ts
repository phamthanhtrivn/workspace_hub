import {
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ReminderEmailStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from './email.service';
import { isDefiniteEmailFailure } from './calendar-reminder-email.service';
import { SendProjectInvitationEmailDto } from './dtos/send-project-invitation-email.dto';
import {
  INVITATION_EMAIL,
  InvitationEmailOutcome,
} from './constants/invitation-email.constants';

/**
 * Sends each project invitation email at most once. Project-service retries the HTTP call
 * when it times out, while the first SMTP send may still succeed, so the receipt keyed by
 * invitationId is what stops the same invitation from being emailed again.
 */
@Injectable()
export class ProjectInvitationEmailService {
  private readonly logger = new Logger(ProjectInvitationEmailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  async deliver(
    dto: SendProjectInvitationEmailDto,
  ): Promise<InvitationEmailOutcome> {
    const receipt = await this.prisma.invitationEmailDelivery.upsert({
      where: { invitationId: dto.invitationId },
      create: { invitationId: dto.invitationId },
      update: {},
    });

    if (receipt.status === ReminderEmailStatus.SENT)
      return InvitationEmailOutcome.ALREADY_SENT;
    if (
      receipt.status === ReminderEmailStatus.UNKNOWN ||
      receipt.status === ReminderEmailStatus.SKIPPED
    )
      return InvitationEmailOutcome.UNKNOWN;
    if (receipt.status === ReminderEmailStatus.PROCESSING) {
      const leaseExpired =
        !receipt.claimedAt ||
        receipt.claimedAt.getTime() < Date.now() - INVITATION_EMAIL.LEASE_MS;
      if (!leaseExpired)
        // The first request is still talking to SMTP: let the caller retry later.
        throw new ConflictException(INVITATION_EMAIL.ALREADY_PROCESSING);
      await this.prisma.invitationEmailDelivery.updateMany({
        where: {
          id: receipt.id,
          status: ReminderEmailStatus.PROCESSING,
          claimedAt: receipt.claimedAt,
        },
        data: {
          status: ReminderEmailStatus.UNKNOWN,
          lastError: INVITATION_EMAIL.UNKNOWN_OUTCOME,
        },
      });
      this.logger.warn(
        `Invitation email ${dto.invitationId} has an expired SMTP claim; manual review required`,
      );
      return InvitationEmailOutcome.UNKNOWN;
    }
    if (receipt.attempts >= INVITATION_EMAIL.MAX_ATTEMPTS)
      return InvitationEmailOutcome.SKIPPED;

    // Configuration problems surface here, before any SMTP intent is recorded.
    const prepared = this.email.prepareProjectInvitationEmail(dto);
    const claimedAt = new Date();
    const claim = await this.prisma.invitationEmailDelivery.updateMany({
      where: {
        id: receipt.id,
        status: receipt.status,
        attempts: receipt.attempts,
      },
      data: {
        status: ReminderEmailStatus.PROCESSING,
        claimedAt,
        attempts: { increment: 1 },
        lastError: null,
      },
    });
    if (!claim.count)
      throw new ConflictException(INVITATION_EMAIL.ALREADY_PROCESSING);

    try {
      await this.email.sendPrepared(prepared);
    } catch (error) {
      const definite = isDefiniteEmailFailure(error);
      await this.prisma.invitationEmailDelivery.updateMany({
        where: {
          id: receipt.id,
          status: ReminderEmailStatus.PROCESSING,
          claimedAt,
        },
        data: {
          status: definite
            ? ReminderEmailStatus.FAILED
            : ReminderEmailStatus.UNKNOWN,
          lastError: definite
            ? INVITATION_EMAIL.DELIVERY_FAILED
            : INVITATION_EMAIL.UNKNOWN_OUTCOME,
        },
      });
      this.logger.warn(
        `Invitation email ${dto.invitationId} ${definite ? 'was rejected by SMTP' : 'has an uncertain SMTP outcome; manual review required'}`,
      );
      if (definite)
        throw new ServiceUnavailableException(INVITATION_EMAIL.DELIVERY_FAILED);
      return InvitationEmailOutcome.UNKNOWN;
    }

    // If this write fails the row stays PROCESSING and is never resent.
    await this.prisma.invitationEmailDelivery.update({
      where: { id: receipt.id },
      data: {
        status: ReminderEmailStatus.SENT,
        sentAt: new Date(),
        lastError: null,
      },
    });
    return InvitationEmailOutcome.SENT;
  }
}
