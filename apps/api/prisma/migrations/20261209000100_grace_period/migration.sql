-- Issue #92: an award's optional grace period, months before its start date and after its end date in which its
-- activity still counts. It extends the start and end dates everywhere; 0 is none. Two columns and their check, add-only:
-- every engagement starts with none, so nothing it holds changes.
ALTER TABLE "Engagement" ADD COLUMN "graceMonthsBefore" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Engagement" ADD COLUMN "graceMonthsAfter" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Engagement" ADD CONSTRAINT "Engagement_graceMonths_check"
  CHECK ("graceMonthsBefore" BETWEEN 0 AND 24 AND "graceMonthsAfter" BETWEEN 0 AND 24);
