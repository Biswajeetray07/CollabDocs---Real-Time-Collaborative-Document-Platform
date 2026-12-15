-- AlterTable: when each code was last emailed, for the resend cooldown (SEC-01).
-- Existing rows take their last-modified time, the closest record of when they were sent.
ALTER TABLE "email_verifications" ADD COLUMN "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "email_verifications" SET "sentAt" = "updatedAt";

ALTER TABLE "password_resets" ADD COLUMN "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "password_resets" SET "sentAt" = "updatedAt";
