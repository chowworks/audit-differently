-- The kind of spending of a QuickBooks name (#116): which cost rules its expenses are checked against. Read from the
-- name where it says it; a person's choice, where it does not, is kept here as a third list on the QuickBooks names
-- list ('spending'): one entry per name for the whole workspace, never an engagement's own (owner's decision,
-- 2026-12-24). Add-only: the other lists' rows keep their rules.
ALTER TABLE "LineAlias" ADD COLUMN "spendingKind" TEXT;

ALTER TABLE "LineAlias" DROP CONSTRAINT "LineAlias_list_check";
ALTER TABLE "LineAlias" ADD CONSTRAINT "LineAlias_list_check" CHECK ("list" IN ('quickbooks', 'payroll', 'spending'));

-- SPENDING_KINDS in packages/types.
ALTER TABLE "LineAlias" ADD CONSTRAINT "LineAlias_spendingKind_check" CHECK ("spendingKind" IS NULL OR "spendingKind" IN (
  'consultants', 'travel', 'mileage', 'conferences', 'equipment', 'supplies', 'participant-support',
  'food-entertainment', 'insurance', 'admin', 'other'));

-- A kind entry is the workspace's, with a kind and no budget line; every other entry keeps its budget line or
-- Unallowable, never both and never neither, and has no kind.
ALTER TABLE "LineAlias" DROP CONSTRAINT "LineAlias_target_check";
ALTER TABLE "LineAlias" ADD CONSTRAINT "LineAlias_target_check" CHECK (
  ("list" = 'spending' AND "spendingKind" IS NOT NULL AND "engagementId" IS NULL
    AND NOT "unallowable" AND "budgetLineName" IS NULL)
  OR ("list" <> 'spending' AND "spendingKind" IS NULL AND (
    ("unallowable" AND "budgetLineName" IS NULL)
    OR (NOT "unallowable" AND "budgetLineName" IS NOT NULL AND length(btrim("budgetLineName")) BETWEEN 1 AND 200))));
