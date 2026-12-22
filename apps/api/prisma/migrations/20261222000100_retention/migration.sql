-- Issue #238 (owner's decisions, 2026-12-22): how long documents are kept.
--
-- The workspace keeps each engagement's documents for a number of years after its award date, or indefinitely (null,
-- the default: what every workspace had before). An engagement may have its own setting instead, since contracts carry
-- different rules: "retentionOwn" says it does, and its "retentionYears" (null: indefinitely) then wins. When the time
-- is up the owner is reminded to export and delete; nothing is ever deleted on its own. Add-only: every workspace starts
-- indefinitely and every engagement follows it, so nothing changes. Workspace_4_admin_lists already keeps the platform
-- admin from changing the workspace's (it allows only the name and lists).
ALTER TABLE "Workspace" ADD COLUMN "retentionYears" INTEGER;
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_retentionYears_check"
  CHECK ("retentionYears" IS NULL OR "retentionYears" BETWEEN 1 AND 50);

ALTER TABLE "Engagement" ADD COLUMN "retentionOwn" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Engagement" ADD COLUMN "retentionYears" INTEGER;
ALTER TABLE "Engagement" ADD CONSTRAINT "Engagement_retention_check"
  CHECK (("retentionYears" IS NULL OR "retentionYears" BETWEEN 1 AND 50)
     AND ("retentionOwn" OR "retentionYears" IS NULL));
