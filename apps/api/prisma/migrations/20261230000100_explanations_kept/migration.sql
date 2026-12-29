-- Budget line explanations (#115), review fixes. Add-only: the earlier 20261221 migrations stay as applied.

-- 1. Read only while a shared link is open, as every other table. 20261222000100_shared_links gave each table that
-- existed when it ran its three restrictive policies; a database that ran it before 20261221000100 (dev, production)
-- has none on this table. Added here only where missing, so a fresh database, where the loop already covered it, is
-- unchanged.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'BudgetLineExplanation' AND policyname = 'shared_link_no_insert') THEN
    CREATE POLICY "shared_link_no_insert" ON "BudgetLineExplanation" AS RESTRICTIVE FOR INSERT
      WITH CHECK ((SELECT "app_shared_link_id"()) IS NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'BudgetLineExplanation' AND policyname = 'shared_link_no_update') THEN
    CREATE POLICY "shared_link_no_update" ON "BudgetLineExplanation" AS RESTRICTIVE FOR UPDATE
      USING ((SELECT "app_shared_link_id"()) IS NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'BudgetLineExplanation' AND policyname = 'shared_link_no_delete') THEN
    CREATE POLICY "shared_link_no_delete" ON "BudgetLineExplanation" AS RESTRICTIVE FOR DELETE
      USING ((SELECT "app_shared_link_id"()) IS NULL);
  END IF;
END $$;

-- 2. Writes: the month is locked FOR SHARE, so a save racing its submit waits for the submit and is then refused (it
-- never lands on a month just submitted). Only a closed month's explanations are written, as before, with one
-- exception: once a month is sent back or reopened (a draft again), each confirmation is taken back (the text kept,
-- confirmedAt cleared), so the corrected month's are confirmed again.
CREATE OR REPLACE FUNCTION "budget_line_explanation_closed_month"() RETURNS trigger AS $$
DECLARE
  month_status TEXT;
  month_engagement TEXT;
BEGIN
  SELECT "status", "engagementId" INTO month_status, month_engagement
    FROM "MonthlyReport" WHERE "id" = NEW."monthlyReportId" FOR SHARE;
  IF TG_OP = 'UPDATE' AND month_status = 'draft' AND NEW."confirmedAt" IS NULL
     AND OLD."confirmedAt" IS NOT NULL AND NEW."text" = OLD."text" THEN
    RETURN NEW;
  END IF;
  IF month_status IS DISTINCT FROM 'closed' THEN
    RAISE EXCEPTION 'a budget line explanation is written only for a closed month' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "BudgetLine" WHERE "id" = NEW."budgetLineId" AND "engagementId" = month_engagement) THEN
    RAISE EXCEPTION 'the budget line is not one of the month''s engagement' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
REVOKE ALL ON FUNCTION "budget_line_explanation_closed_month"() FROM PUBLIC;

-- 3. Deletes: a submitted month's explanations printed on its form, so they are not deleted while that month and its
-- engagement stand (removing the budget line alone is refused). Deleting the month, the engagement or the workspace
-- still takes them: by then the month or the engagement is gone.
CREATE OR REPLACE FUNCTION "budget_line_explanation_kept"() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "MonthlyReport" m JOIN "Engagement" e ON e."id" = m."engagementId"
     WHERE m."id" = OLD."monthlyReportId" AND m."status" = 'submitted'
  ) THEN
    RAISE EXCEPTION 'a submitted month''s budget line explanations stay as printed on its form' USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
REVOKE ALL ON FUNCTION "budget_line_explanation_kept"() FROM PUBLIC;
CREATE TRIGGER "BudgetLineExplanation_5_kept" BEFORE DELETE ON "BudgetLineExplanation"
  FOR EACH ROW EXECUTE FUNCTION "budget_line_explanation_kept"();
