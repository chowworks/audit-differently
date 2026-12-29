-- Reserved time (owner's decision, 2026-12-29): the share of a staff member's time kept for work no program pays for
-- (professional development, say), set on the staff list. "Shared, by payroll hours" takes it off the hours the time
-- report shows them on a program. 0 to 90 percent, to the hundredth; 0 for everyone already on the list. Add-only.
ALTER TABLE "StaffMember"
  ADD COLUMN "reservedPercent" DECIMAL(5, 2) NOT NULL DEFAULT 0,
  ADD CONSTRAINT "StaffMember_reservedPercent_check" CHECK ("reservedPercent" >= 0 AND "reservedPercent" <= 90);

-- A bookkeeper reads none of the staff list (migration 20261018000100), yet enters the lines "Shared, by payroll hours"
-- is proposed for: so the proposal reads the reserved time alone, the name and percent of each person who has some,
-- for an owner or bookkeeper of that workspace, never another's.
CREATE FUNCTION "app_staff_reserved_time"(ws TEXT) RETURNS TABLE ("name" TEXT, "reservedPercent" NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s."name", s."reservedPercent" FROM "StaffMember" s
  WHERE s."workspaceId" = ws AND s."reservedPercent" > 0
    AND ws = ANY ("app_workspace_ids"())
    AND EXISTS (SELECT 1 FROM "Membership" m
                WHERE m."workspaceId" = ws AND m."userId" = "app_user_id"() AND m."role" IN ('owner', 'bookkeeper'))
$$;
REVOKE ALL ON FUNCTION "app_staff_reserved_time"(TEXT) FROM PUBLIC;
