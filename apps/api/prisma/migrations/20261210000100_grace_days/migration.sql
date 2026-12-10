-- Issue #92 (owner's decisions, 2026-12-10): the grace period is days only, 0 to 90 each side, and only widens the
-- dates a transaction may carry. The unit columns go. No engagement in production has a grace period yet (the earlier
-- grace migrations reach production together with this one); a value kept elsewhere becomes days, capped at 90.
ALTER TABLE "Engagement" DROP CONSTRAINT "Engagement_grace_check";
UPDATE "Engagement" SET
  "graceBefore" = LEAST(CASE WHEN "graceBeforeUnit" = 'months' THEN "graceBefore" * 30 ELSE "graceBefore" END, 90),
  "graceAfter" = LEAST(CASE WHEN "graceAfterUnit" = 'months' THEN "graceAfter" * 30 ELSE "graceAfter" END, 90)
WHERE "graceBefore" > 0 OR "graceAfter" > 0;
ALTER TABLE "Engagement" DROP COLUMN "graceBeforeUnit";
ALTER TABLE "Engagement" DROP COLUMN "graceAfterUnit";
ALTER TABLE "Engagement" ADD CONSTRAINT "Engagement_grace_check"
  CHECK ("graceBefore" BETWEEN 0 AND 90 AND "graceAfter" BETWEEN 0 AND 90);
