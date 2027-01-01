-- The funder's monitor (GitHub issue #237, phase 2): a person of the funder's with an account of their own, invited by a
-- workspace's owner like anyone else ("Membership"."role" = 'monitor'), who reads the submitted months of the engagements
-- the owner confirmed, through the funder page, and nothing else.
--
-- Every tenant table lets any member of the workspace read and write its rows, so a monitor is never counted as one:
-- "workspaces_of_user" leaves the role out, and every existing query answers a monitor nothing. Their own page sets, for
-- one engagement at a time:
--   app.workspace_ids  the engagement's workspace, worked out by "monitor_workspace" from the owner's confirmation, so
--                      one taken away applies to the next query
--   app.user_id        nothing: the policies that admit a person by their own id do not apply
--   app.shared_link    'monitor:<engagement id>': the mark under which the database already refuses every write but an
--                      access-log line (migration 20261222000100), and which narrows the reads below
-- Add-only: no membership has the role yet, so nothing changes for anyone.
SET lock_timeout = '10s';

-- The workspaces a person belongs to. As before, less the ones they only monitor.
CREATE OR REPLACE FUNCTION "workspaces_of_user"(uid TEXT) RETURNS TEXT[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(array_agg(DISTINCT "workspaceId"), ARRAY[]::TEXT[]) FROM "Membership"
  WHERE "userId" = uid AND "role" <> 'monitor'
$$;

CREATE TABLE "MonitorEngagement" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "engagementId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MonitorEngagement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MonitorEngagement_membershipId_engagementId_key" ON "MonitorEngagement"("membershipId", "engagementId");
CREATE INDEX "MonitorEngagement_engagementId_idx" ON "MonitorEngagement"("engagementId");
CREATE INDEX "MonitorEngagement_workspaceId_idx" ON "MonitorEngagement"("workspaceId");
ALTER TABLE "MonitorEngagement" ADD CONSTRAINT "MonitorEngagement_membershipId_fkey" FOREIGN KEY ("membershipId")
  REFERENCES "Membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MonitorEngagement" ADD CONSTRAINT "MonitorEngagement_engagementId_fkey" FOREIGN KEY ("engagementId")
  REFERENCES "Engagement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TRIGGER "MonitorEngagement_1_set_tenant" BEFORE INSERT OR UPDATE ON "MonitorEngagement"
  FOR EACH ROW EXECUTE FUNCTION "set_tenant_from_parent"('Engagement', 'engagementId');

-- The membership is a monitor's, of the engagement's own workspace.
CREATE FUNCTION "monitor_engagement_membership"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Membership" m
     WHERE m."id" = NEW."membershipId" AND m."workspaceId" = NEW."workspaceId" AND m."role" = 'monitor'
  ) THEN
    RAISE EXCEPTION 'Only a monitor of this workspace is given its engagements' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "monitor_engagement_membership"() FROM PUBLIC;
CREATE TRIGGER "MonitorEngagement_2_membership" BEFORE INSERT OR UPDATE ON "MonitorEngagement"
  FOR EACH ROW EXECUTE FUNCTION "monitor_engagement_membership"();
CREATE TRIGGER "MonitorEngagement_3_keep" BEFORE UPDATE ON "MonitorEngagement"
  FOR EACH ROW EXECUTE FUNCTION "forbid_reparent"('membershipId', 'engagementId', 'workspaceId');

-- A monitor is the funder's person and a member is the team's: neither becomes the other by a change of role. The person
-- is removed and invited again, so nobody turns an outsider into a member with one click.
CREATE FUNCTION "membership_monitor_kept"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD."role" = 'monitor') <> (NEW."role" = 'monitor') THEN
    RAISE EXCEPTION 'A monitor''s role cannot be changed, and no one is made a monitor by a change of role' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "membership_monitor_kept"() FROM PUBLIC;
CREATE TRIGGER "Membership_4_monitor_kept" BEFORE UPDATE ON "Membership"
  FOR EACH ROW EXECUTE FUNCTION "membership_monitor_kept"();

-- Owners alone invite a monitor: never the platform admin, whose mark admits every other role.
CREATE POLICY "monitor_owners_only" ON "Membership" AS RESTRICTIVE FOR INSERT
  WITH CHECK ("role" <> 'monitor' OR NOT (SELECT "app_is_admin"()));

-- ── What a monitor may open ──────────────────────────────────────────────────
-- Across workspaces, so they run as the owner of the tables; each answers for the one person it is given.

CREATE FUNCTION "monitor_engagements"(uid TEXT)
RETURNS TABLE ("id" TEXT, "workspaceId" TEXT, "name" TEXT, "number" TEXT, "funder" TEXT, "workspaceName" TEXT,
  "submittedMonths" INTEGER, "lastMonth" TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT e."id", e."workspaceId", e."name", e."number", e."funder", w."name", r."n", r."last"
    FROM "Membership" m
    JOIN "MonitorEngagement" g ON g."membershipId" = m."id"
    JOIN "Engagement" e ON e."id" = g."engagementId" AND e."workspaceId" = m."workspaceId"
    JOIN "Workspace" w ON w."id" = e."workspaceId"
    CROSS JOIN LATERAL (
      SELECT count(*)::INTEGER AS "n", max(x."period") AS "last" FROM "MonthlyReport" x
       WHERE x."engagementId" = e."id" AND x."status" = 'submitted'
    ) r
   WHERE m."userId" = uid AND m."role" = 'monitor'
   ORDER BY w."name", e."name", e."id"
$$;
REVOKE ALL ON FUNCTION "monitor_engagements"(TEXT) FROM PUBLIC;

-- The workspace of an engagement confirmed for this monitor, or null.
CREATE FUNCTION "monitor_workspace"(uid TEXT, engagement TEXT) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT g."workspaceId" FROM "Membership" m JOIN "MonitorEngagement" g ON g."membershipId" = m."id"
   WHERE m."userId" = uid AND m."role" = 'monitor' AND g."engagementId" = engagement
$$;
REVOKE ALL ON FUNCTION "monitor_workspace"(TEXT, TEXT) FROM PUBLIC;

-- The workspaces that made this person a monitor: for the "Joined" line of their first sign-in.
CREATE FUNCTION "workspaces_monitored_by"(uid TEXT) RETURNS TEXT[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(array_agg(DISTINCT "workspaceId"), ARRAY[]::TEXT[]) FROM "Membership"
  WHERE "userId" = uid AND "role" = 'monitor'
$$;
REVOKE ALL ON FUNCTION "workspaces_monitored_by"(TEXT) FROM PUBLIC;

-- The engagement a monitor's request is opening, or null for every other request.
CREATE FUNCTION "app_monitor_engagement_id"() RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN "app_shared_link_id"() LIKE 'monitor:%' THEN substr("app_shared_link_id"(), 9) END
$$;

-- ── Policies ─────────────────────────────────────────────────────────────────
-- Owners confirm and take away; trusted work hands an invitation's to the account that claims it (GET /me).
ALTER TABLE "MonitorEngagement" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "MonitorEngagement" FOR SELECT
  USING ("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[]) OR (SELECT "app_is_system"()));
CREATE POLICY "tenant_insert" ON "MonitorEngagement" FOR INSERT
  WITH CHECK (("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[])
      AND "createdById" = (SELECT "app_user_id"())) OR (SELECT "app_is_system"()));
CREATE POLICY "tenant_update" ON "MonitorEngagement" FOR UPDATE USING (false);
CREATE POLICY "tenant_delete" ON "MonitorEngagement" FOR DELETE
  USING ("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[]));
CREATE POLICY "shared_link_no_insert" ON "MonitorEngagement" AS RESTRICTIVE FOR INSERT WITH CHECK ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_update" ON "MonitorEngagement" AS RESTRICTIVE FOR UPDATE USING ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_delete" ON "MonitorEngagement" AS RESTRICTIVE FOR DELETE USING ((SELECT "app_shared_link_id"()) IS NULL);

-- A monitor's request reads its one engagement, its submitted months and what is on them, so a mistake in the API shows
-- no other engagement and no month in progress. An expense's or a payment's month is looked up under the month's own
-- policy, so only those of a month it reads are read.
CREATE POLICY "monitor_reads" ON "Engagement" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL OR "id" = (SELECT "app_monitor_engagement_id"()));
CREATE POLICY "monitor_reads" ON "MonthlyReport" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR ("engagementId" = (SELECT "app_monitor_engagement_id"()) AND "status" = 'submitted'));
CREATE POLICY "monitor_reads" ON "Expense" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR EXISTS (SELECT 1 FROM "MonthlyReport" r WHERE r."id" = "monthlyReportId"));
CREATE POLICY "monitor_reads" ON "WexPayment" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR EXISTS (SELECT 1 FROM "MonthlyReport" r WHERE r."id" = "monthlyReportId"));
CREATE POLICY "monitor_reads" ON "Participant" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL OR "engagementId" = (SELECT "app_monitor_engagement_id"()));
