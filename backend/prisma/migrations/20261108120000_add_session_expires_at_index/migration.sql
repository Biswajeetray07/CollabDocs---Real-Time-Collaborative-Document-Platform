-- CreateIndex: supports the DATA-07 retention cleanup (DELETE FROM "sessions" WHERE "expiresAt" < cutoff).
CREATE INDEX "sessions_expiresAt_idx" ON "sessions"("expiresAt");
