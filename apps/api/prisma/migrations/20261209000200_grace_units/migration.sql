-- Issue #92: a grace period is counted in days or in months, each side on its own (owner's decision, 2026-12-09:
-- federal closeout periods are written in days, other awards in months). The two counts are renamed from months and
-- each gets its unit; every row keeps its count, in months. Not yet on production: it follows 20261209000100.
ALTER TABLE "Engagement" DROP CONSTRAINT "Engagement_graceMonths_check";
ALTER TABLE "Engagement" RENAME COLUMN "graceMonthsBefore" TO "graceBefore";
ALTER TABLE "Engagement" RENAME COLUMN "graceMonthsAfter" TO "graceAfter";
ALTER TABLE "Engagement" ADD COLUMN "graceBeforeUnit" TEXT NOT NULL DEFAULT 'months';
ALTER TABLE "Engagement" ADD COLUMN "graceAfterUnit" TEXT NOT NULL DEFAULT 'months';
ALTER TABLE "Engagement" ADD CONSTRAINT "Engagement_grace_check" CHECK (
  "graceBeforeUnit" IN ('days', 'months') AND "graceAfterUnit" IN ('days', 'months')
  AND "graceBefore" BETWEEN 0 AND (CASE WHEN "graceBeforeUnit" = 'days' THEN 730 ELSE 24 END)
  AND "graceAfter" BETWEEN 0 AND (CASE WHEN "graceAfterUnit" = 'days' THEN 730 ELSE 24 END)
);
