-- Issue #96: the numbers a platform admin sets for every workspace in Admin tools → System settings. The first is the
-- most funders an award may have. Append-only, as ExpenseMatchingSetting: each save is a new row, the newest per key is
-- in force, and a key with no row uses its default (DEFAULT_MAX_FUNDERS). Everyone signed in reads it; only a platform
-- admin adds a row, in their own name; nobody changes or removes one.
CREATE TABLE "SystemSetting" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "value" INTEGER NOT NULL,
  "changedById" TEXT NOT NULL,
  "changedByEmail" TEXT,
  "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SystemSetting_value_check" CHECK ("key" = 'max-funders' AND "value" BETWEEN 2 AND 50)
);
CREATE INDEX "SystemSetting_key_changedAt_idx" ON "SystemSetting"("key", "changedAt");

ALTER TABLE "SystemSetting" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "SystemSetting" FOR SELECT USING (true);
CREATE POLICY "tenant_insert" ON "SystemSetting" FOR INSERT
  WITH CHECK ((SELECT "app_is_admin"()) AND "changedById" = (SELECT "app_user_id"()));
CREATE POLICY "tenant_update" ON "SystemSetting" FOR UPDATE USING (false);
CREATE POLICY "tenant_delete" ON "SystemSetting" FOR DELETE USING (false);
-- A request opening a shared link writes nothing here (migration 20261222000100).
CREATE POLICY "shared_link_no_insert" ON "SystemSetting" AS RESTRICTIVE FOR INSERT WITH CHECK ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_update" ON "SystemSetting" AS RESTRICTIVE FOR UPDATE USING ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_delete" ON "SystemSetting" AS RESTRICTIVE FOR DELETE USING ((SELECT "app_shared_link_id"()) IS NULL);

-- The API holds an award to the setting; the database keeps only the most the setting can ever be (MAX_FUNDERS_RANGE).
ALTER TABLE "Engagement" DROP CONSTRAINT "Engagement_funders_check";
ALTER TABLE "Engagement" ADD CONSTRAINT "Engagement_funders_check"
  CHECK (CASE WHEN jsonb_typeof("funders") = 'array' THEN jsonb_array_length("funders") <= 50 ELSE false END);
