export const INVITATION_EMAIL = {
  /** A claim older than this has an unknown SMTP outcome and is never resent automatically. */
  LEASE_MS: 5 * 60_000,
  MAX_ATTEMPTS: 3,
  ALREADY_PROCESSING: 'Project invitation email is already being sent',
  DELIVERY_FAILED: 'SMTP rejected the project invitation email',
  UNKNOWN_OUTCOME:
    'SMTP delivery outcome requires review; automatic resend disabled',
  SENT: 'Project invitation email sent successfully',
  ALREADY_HANDLED: 'Project invitation email was already handled',
} as const;

export enum InvitationEmailOutcome {
  SENT = 'SENT',
  ALREADY_SENT = 'ALREADY_SENT',
  UNKNOWN = 'UNKNOWN',
  SKIPPED = 'SKIPPED',
}
