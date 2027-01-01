-- Issue #254: daily budgets for AI reading, one per workspace and one for the whole app. How many times each workspace
-- sent something to AI on each day (US Eastern), kept here so a deploy or a second instance does not start the count again.
-- A count only: never a file, a person or anything read. Add-only.
-- The SystemSetting check below needs the table to itself; give up rather than hold up the running API behind it.
SET lock_timeout = '10s';

CREATE TABLE "AiReadDay" (
  "workspaceId" TEXT NOT NULL,
  "day" DATE NOT NULL,
  "reads" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "AiReadDay_pkey" PRIMARY KEY ("workspaceId", "day"),
  CONSTRAINT "AiReadDay_reads_check" CHECK ("reads" >= 0),
  CONSTRAINT "AiReadDay_workspaceId_fkey" FOREIGN KEY ("workspaceId")
    REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AiReadDay_day_idx" ON "AiReadDay"("day");

-- A workspace's owners and bookkeepers read its counts: never an auditor, a shared link or a person outside it. Nobody
-- writes one but ai_read_take below, which names the workspace itself after checking the caller writes there, so
-- the table needs no set_tenant or keep trigger.
ALTER TABLE "AiReadDay" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "AiReadDay" FOR SELECT
  USING ("workspaceId" = ANY ((SELECT "app_writer_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_insert" ON "AiReadDay" FOR INSERT WITH CHECK (false);
CREATE POLICY "tenant_update" ON "AiReadDay" FOR UPDATE USING (false);
CREATE POLICY "tenant_delete" ON "AiReadDay" FOR DELETE USING (false);
-- A request opening a shared link writes nothing here (migration 20261222000100).
CREATE POLICY "shared_link_no_insert" ON "AiReadDay" AS RESTRICTIVE FOR INSERT WITH CHECK ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_update" ON "AiReadDay" AS RESTRICTIVE FOR UPDATE USING ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_delete" ON "AiReadDay" AS RESTRICTIVE FOR DELETE USING ((SELECT "app_shared_link_id"()) IS NULL);

-- Takes one read from today's budgets, and answers whether it was taken and both counts. A NULL limit only counts (log
-- mode). A read refused is not counted, so a workspace past its own budget uses up nothing of the app's. It runs as the
-- owner because the app's total adds up every workspace, which no caller may read; the total is all it answers of them.
-- One at a time (the lock lasts for this one short statement's transaction), so two reads never both take the last one.
CREATE FUNCTION "ai_read_take"(workspace_id TEXT, workspace_limit INTEGER, app_limit INTEGER)
RETURNS TABLE ("taken" BOOLEAN, "workspaceReads" INTEGER, "appReads" INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  today DATE := (clock_timestamp() AT TIME ZONE 'America/New_York')::DATE;
  own INTEGER;
  everyone INTEGER;
  ok BOOLEAN;
BEGIN
  IF "app_shared_link_id"() IS NOT NULL OR workspace_id IS NULL
     OR NOT (workspace_id = ANY ("app_writer_workspace_ids"())) THEN
    RAISE EXCEPTION 'AI reads are counted for a workspace the caller writes to only' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ai-read-budget'));
  SELECT COALESCE(SUM(d."reads") FILTER (WHERE d."workspaceId" = workspace_id), 0)::INTEGER,
         COALESCE(SUM(d."reads"), 0)::INTEGER
    INTO own, everyone
    FROM "AiReadDay" d WHERE d."day" = today;
  ok := (workspace_limit IS NULL OR own < workspace_limit) AND (app_limit IS NULL OR everyone < app_limit);
  IF ok THEN
    INSERT INTO "AiReadDay" AS d ("workspaceId", "day", "reads") VALUES (workspace_id, today, 1)
      ON CONFLICT ON CONSTRAINT "AiReadDay_pkey" DO UPDATE SET "reads" = d."reads" + 1;
    own := own + 1;
    everyone := everyone + 1;
  END IF;
  RETURN QUERY SELECT ok, own, everyone;
END;
$$;
REVOKE ALL ON FUNCTION "ai_read_take"(TEXT, INTEGER, INTEGER) FROM PUBLIC;

-- The two budgets and the person's request limit are system settings: the same keys and ranges as SYSTEM_SETTINGS in packages/types.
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
    WHEN 'person-limit-times' THEN "value" BETWEEN 1 AND 10
    WHEN 'ai-reads-workspace-day' THEN "value" BETWEEN 1 AND 100000
    WHEN 'ai-reads-app-day' THEN "value" BETWEEN 1 AND 100000
    ELSE false
  END
);
