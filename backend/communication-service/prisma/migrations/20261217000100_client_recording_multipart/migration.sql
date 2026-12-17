-- AlterTable
ALTER TABLE "meeting_recordings" ADD COLUMN "upload_id" TEXT;

-- DropIndex
DROP INDEX IF EXISTS "meeting_recordings_one_active";

-- CreateIndex
CREATE UNIQUE INDEX "meeting_recordings_one_active"
ON "meeting_recordings"("meeting_id", "started_by")
WHERE "status" IN ('STARTING', 'RECORDING', 'PAUSING', 'PAUSED', 'PROCESSING');
