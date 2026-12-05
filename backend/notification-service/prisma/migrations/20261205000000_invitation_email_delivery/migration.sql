CREATE TABLE invitation_email_deliveries (
  id TEXT NOT NULL PRIMARY KEY,
  invitation_id TEXT NOT NULL,
  status "ReminderEmailStatus" NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  claimed_at TIMESTAMP(3),
  sent_at TIMESTAMP(3),
  last_error TEXT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX invitation_email_deliveries_invitation_id_key
  ON invitation_email_deliveries(invitation_id);
