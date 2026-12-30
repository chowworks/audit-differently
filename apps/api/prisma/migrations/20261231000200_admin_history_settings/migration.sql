-- Admin tools follow-on to #96 (Chow, 2026-12-29): more numbers become system settings, and one Admin change history.
-- Add-only: no row is rewritten, and every check below only widens or adds what a value may be.

-- ── SystemSetting: every key and its range ─────────────────────────────────
-- The same keys and ranges as SYSTEM_SETTINGS in packages/types; a key not listed here is refused.
ALTER TABLE "SystemSetting" DROP CONSTRAINT "SystemSetting_value_check";
ALTER TABLE "SystemSetting" ADD CONSTRAINT "SystemSetting_value_check" CHECK (
  CASE "key"
    WHEN 'max-funders' THEN "value" BETWEEN 2 AND 50
    WHEN 'max-grace-days' THEN "value" BETWEEN 0 AND 365
    WHEN 'max-retention-years' THEN "value" BETWEEN 1 AND 100
    WHEN 'shared-link-days' THEN "value" BETWEEN 1 AND 90
    WHEN 'shared-link-max-days' THEN "value" BETWEEN 1 AND 90
    WHEN 'shared-session-minutes' THEN "value" BETWEEN 10 AND 480
    WHEN 'shared-code-minutes' THEN "value" BETWEEN 5 AND 60
    WHEN 'shared-code-tries' THEN "value" BETWEEN 3 AND 10
    WHEN 'max-program-names' THEN "value" BETWEEN 1 AND 100
    WHEN 'max-platform-admins' THEN "value" BETWEEN 2 AND 100
    WHEN 'unfiled-email-days' THEN "value" BETWEEN 7 AND 365
    ELSE false
  END
);

-- The API holds a grace period and a retention period to the setting; the database keeps only the most it can be.
ALTER TABLE "Engagement" DROP CONSTRAINT "Engagement_grace_check";
ALTER TABLE "Engagement" ADD CONSTRAINT "Engagement_grace_check"
  CHECK ("graceBefore" BETWEEN 0 AND 365 AND "graceAfter" BETWEEN 0 AND 365);
ALTER TABLE "Workspace" DROP CONSTRAINT "Workspace_retentionYears_check";
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_retentionYears_check"
  CHECK ("retentionYears" IS NULL OR "retentionYears" BETWEEN 1 AND 100);
ALTER TABLE "Engagement" DROP CONSTRAINT "Engagement_retention_check";
ALTER TABLE "Engagement" ADD CONSTRAINT "Engagement_retention_check"
  CHECK (("retentionYears" IS NULL OR "retentionYears" BETWEEN 1 AND 100)
     AND ("retentionOwn" OR "retentionYears" IS NULL));

-- ── AdminAction: what a platform admin did that has no history of its own ──
-- Today an email run again (Admin tools → Email administration). Append-only, no workspace and no foreign keys (like
-- PlatformRoleChange): only the admin's mark reads it or adds to it, in the admin's own name; nobody changes or
-- removes a row. `detail` is what the Admin change history shows: the address the email went to and its state, never
-- its sender, subject or attachments.
CREATE TABLE "AdminAction" (
  "id" TEXT NOT NULL,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actorId" TEXT NOT NULL,
  "actorEmail" TEXT,
  "kind" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "detail" TEXT NOT NULL,
  CONSTRAINT "AdminAction_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AdminAction_kind_check" CHECK ("kind" IN ('email-run-again')),
  CONSTRAINT "AdminAction_text_check" CHECK (char_length("subject") <= 300 AND char_length("detail") <= 500)
);
CREATE INDEX "AdminAction_at_idx" ON "AdminAction"("at");

ALTER TABLE "AdminAction" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "AdminAction" FOR SELECT USING ((SELECT "app_is_admin"()));
CREATE POLICY "tenant_insert" ON "AdminAction" FOR INSERT
  WITH CHECK ((SELECT "app_is_admin"()) AND "actorId" = (SELECT "app_user_id"()));
CREATE POLICY "tenant_update" ON "AdminAction" FOR UPDATE USING (false);
CREATE POLICY "tenant_delete" ON "AdminAction" FOR DELETE USING (false);
-- A request opening a shared link writes nothing here (migration 20261222000100).
CREATE POLICY "shared_link_no_insert" ON "AdminAction" AS RESTRICTIVE FOR INSERT WITH CHECK ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_update" ON "AdminAction" AS RESTRICTIVE FOR UPDATE USING ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_delete" ON "AdminAction" AS RESTRICTIVE FOR DELETE USING ((SELECT "app_shared_link_id"()) IS NULL);
