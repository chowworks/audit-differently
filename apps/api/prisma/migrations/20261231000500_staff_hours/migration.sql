-- Hours an owner types for a staff member's month (owner's decision, 2026-12-30): a person on several engagements
-- whose pay names no program is split by their hours on each, out of all the hours they worked. The time report's hours
-- come first; these are for a month whose time report shows no program. One row per person and month: the hours on each
-- engagement (by its id, at most 50) and all the hours worked. The workspace payroll match reads them; Save keeps the
-- split, hours included, on the lines it writes. Owners change them, owners and auditors read them, as the staff list.
-- A person's pay that names no program is allocated by hours or excluded ("exclude it or you allocate it"): an excluded
-- month keeps no hours, and none of that pay is charged to any grant.
-- Add-only. The DROP only clears the dev database, which applied an earlier draft of this table under migration names
-- that clashed with another branch's (20261231000300/0400); no other database has the table.
DROP TABLE IF EXISTS "StaffHours" CASCADE;
CREATE TABLE "StaffHours" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "staffMemberId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "engagements" JSONB NOT NULL,
    "allHours" DECIMAL(7, 2),
    "excluded" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffHours_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StaffHours_period_check" CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    CONSTRAINT "StaffHours_allHours_check" CHECK (
      ("excluded" AND "allHours" IS NULL AND jsonb_array_length("engagements") = 0)
      OR (NOT "excluded" AND "allHours" > 0 AND "allHours" <= 744)
    ),
    CONSTRAINT "StaffHours_engagements_check"
      CHECK (jsonb_typeof("engagements") = 'array' AND jsonb_array_length("engagements") <= 50)
);
CREATE UNIQUE INDEX "StaffHours_staffMemberId_period_key" ON "StaffHours"("staffMemberId", "period");
CREATE INDEX "StaffHours_workspaceId_period_idx" ON "StaffHours"("workspaceId", "period");
ALTER TABLE "StaffHours" ADD CONSTRAINT "StaffHours_staffMemberId_fkey" FOREIGN KEY ("staffMemberId")
  REFERENCES "StaffMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant: the person's workspace (`staff_row_tenant`, migration 20261018000100). Neither the person nor the month moves.
CREATE TRIGGER "StaffHours_1_set_tenant" BEFORE INSERT OR UPDATE ON "StaffHours"
  FOR EACH ROW EXECUTE FUNCTION "staff_row_tenant"();
CREATE TRIGGER "StaffHours_3_keep" BEFORE UPDATE ON "StaffHours"
  FOR EACH ROW EXECUTE FUNCTION "forbid_reparent"('staffMemberId', 'period', 'workspaceId');

ALTER TABLE "StaffHours" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "StaffHours" FOR SELECT
  USING ("workspaceId" = ANY ((SELECT "app_staff_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_insert" ON "StaffHours" FOR INSERT
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_update" ON "StaffHours" FOR UPDATE
  USING ("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[]))
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_delete" ON "StaffHours" FOR DELETE
  USING ("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[]));
-- A shared link's request writes nothing here (migration 20261222000100).
CREATE POLICY "shared_link_no_insert" ON "StaffHours" AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_update" ON "StaffHours" AS RESTRICTIVE FOR UPDATE
  USING ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_delete" ON "StaffHours" AS RESTRICTIVE FOR DELETE
  USING ((SELECT "app_shared_link_id"()) IS NULL);
