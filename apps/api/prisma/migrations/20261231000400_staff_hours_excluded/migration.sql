-- A person's pay that names no program is allocated by hours or excluded (owner's decision, 2026-12-30): "exclude it or
-- you allocate it". An excluded month keeps no hours: none of that pay is charged to any grant. Add-only: every row so
-- far has hours, so it stays allocated.
ALTER TABLE "StaffHours" ADD COLUMN "excluded" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StaffHours" ALTER COLUMN "allHours" DROP NOT NULL;
ALTER TABLE "StaffHours" DROP CONSTRAINT "StaffHours_allHours_check";
ALTER TABLE "StaffHours" ADD CONSTRAINT "StaffHours_allHours_check" CHECK (
  ("excluded" AND "allHours" IS NULL AND jsonb_array_length("engagements") = 0)
  OR (NOT "excluded" AND "allHours" > 0 AND "allHours" <= 744)
);
