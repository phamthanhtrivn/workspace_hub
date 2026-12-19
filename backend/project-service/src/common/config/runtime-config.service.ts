import { Injectable } from '@nestjs/common';
import { requireInternalServiceKey } from '../auth/service-key';

@Injectable()
export class RuntimeConfigService {
  readonly notificationServiceUrl = this.requiredBaseUrl(
    process.env.NOTIFICATION_SERVICE_URL,
    'NOTIFICATION_SERVICE_URL',
  );
  readonly communicationServiceUrl = this.baseUrl(
    process.env.COMMUNICATION_SERVICE_URL ?? 'http://localhost:8083',
  );
  readonly documentServiceUrl = this.baseUrl(
    process.env.DOCUMENT_SERVICE_URL ?? 'http://localhost:8085',
  );
  readonly frontendUrl = this.baseUrl(process.env.FRONTEND_URL ?? 'http://localhost:3000');
  readonly notificationServiceKey = this.required(
    process.env.PROJECT_TO_NOTIFICATION_KEY,
    'PROJECT_TO_NOTIFICATION_KEY',
  );
  readonly communicationServiceKey = requireInternalServiceKey(process.env.PROJECT_TO_COMMUNICATION_KEY);
  readonly documentServiceKey = requireInternalServiceKey(process.env.PROJECT_TO_DOCUMENT_KEY);
  readonly communicationCallerKey = requireInternalServiceKey(process.env.COMMUNICATION_TO_PROJECT_KEY);
  readonly documentCallerKey = requireInternalServiceKey(process.env.DOCUMENT_TO_PROJECT_KEY);
  readonly httpTimeoutMs = this.positiveInteger(process.env.SERVICE_HTTP_TIMEOUT_MS, 5_000);
  /** Notification-service answers only after SMTP finishes, which often takes longer than 5s. */
  readonly emailHttpTimeoutMs = this.positiveInteger(process.env.SERVICE_EMAIL_HTTP_TIMEOUT_MS, 45_000);
  readonly outboxPollIntervalMs = this.positiveInteger(process.env.OUTBOX_POLL_INTERVAL_MS, 2_000);
  readonly outboxBatchSize = this.positiveInteger(process.env.OUTBOX_BATCH_SIZE, 20);
  readonly outboxMaxAttempts = this.positiveInteger(process.env.OUTBOX_MAX_ATTEMPTS, 5);
  readonly projectDeadlineReminderIntervalMs = this.positiveInteger(
    process.env.PROJECT_DEADLINE_REMINDER_INTERVAL_MS,
    900_000,
  );
  readonly corsAllowedOrigins = this.list(
    process.env.CORS_ALLOWED_ORIGINS ?? process.env.FRONTEND_URL ?? 'http://localhost:3000',
  );

  private baseUrl(value: string): string {
    return value.replace(/\/+$/, '');
  }

  private requiredBaseUrl(value: string | undefined, key: string): string {
    return this.baseUrl(this.required(value, key));
  }

  private required(value: string | undefined, key: string): string {
    if (!value?.trim()) throw new Error(`${key} must be configured`);
    return value;
  }

  private optional(value: string | undefined): string | undefined {
    const trimmed = value?.trim();
    return trimmed || undefined;
  }

  private positiveInteger(value: string | undefined, fallback: number): number {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  }

  private list(value: string): string[] {
    return value.split(',').map((item) => item.trim()).filter(Boolean);
  }
}
