-- Shared links' code tries and session length are system settings now (Admin tools → System settings).

-- Tries for each code may be set up to 10: the count of tries holds up to the setting's highest.
ALTER TABLE "ShareLinkAccess" DROP CONSTRAINT "ShareLinkAccess_attempts_check";
ALTER TABLE "ShareLinkAccess" ADD CONSTRAINT "ShareLinkAccess_attempts_check" CHECK ("attempts" BETWEEN 0 AND 10);

-- A session's end is fixed when the code opens it, so a later change to the session length moves only new sessions:
-- raising it never opens again a page that has already closed. Null on sessions opened before this (60 minutes).
ALTER TABLE "ShareLinkAccess" ADD COLUMN "sessionEndsAt" TIMESTAMP(3);
ALTER TABLE "ShareLinkAccess" ADD CONSTRAINT "ShareLinkAccess_session_ends_check"
  CHECK ("sessionEndsAt" IS NULL OR ("sessionStartedAt" IS NOT NULL AND "sessionEndsAt" > "sessionStartedAt"));
