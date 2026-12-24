-- Budget line explanations (GitHub issue #115): why each budget line's spending to date is where it is against an
-- even pace, written for one counted month and printed in Section III, Comments, of that month's funder form once a
-- person confirms it. One row per month and budget line. Written on the burn rate page after the month is closed:
-- only a closed month's rows change (trigger BudgetLineExplanation_4_closed_month), so a submitted month's stay as
-- printed. A row an AI drafted has no confirmedAt until a person confirms or edits it; a person's own text is
-- confirmed as they save it.

CREATE TABLE "BudgetLineExplanation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "monthlyReportId" TEXT NOT NULL,
    "budgetLineId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "draftedByAi" BOOLEAN NOT NULL DEFAULT false,
    "confirmedAt" TIMESTAMP(3),
    "confirmedByEmail" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BudgetLineExplanation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BudgetLineExplanation_text_check" CHECK (char_length("text") BETWEEN 1 AND 2000),
    -- Confirmed means by someone: both or neither.
    CONSTRAINT "BudgetLineExplanation_confirmed_check"
      CHECK (("confirmedAt" IS NULL) = ("confirmedByEmail" IS NULL))
);
CREATE UNIQUE INDEX "BudgetLineExplanation_monthlyReportId_budgetLineId_key"
  ON "BudgetLineExplanation"("monthlyReportId", "budgetLineId");
CREATE INDEX "BudgetLineExplanation_budgetLineId_idx" ON "BudgetLineExplanation"("budgetLineId");
CREATE INDEX "BudgetLineExplanation_workspaceId_idx" ON "BudgetLineExplanation"("workspaceId");
ALTER TABLE "BudgetLineExplanation" ADD CONSTRAINT "BudgetLineExplanation_monthlyReportId_fkey"
  FOREIGN KEY ("monthlyReportId") REFERENCES "MonthlyReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BudgetLineExplanation" ADD CONSTRAINT "BudgetLineExplanation_budgetLineId_fkey"
  FOREIGN KEY ("budgetLineId") REFERENCES "BudgetLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant: the month's workspace. Neither the month nor the line changes once written.
CREATE TRIGGER "BudgetLineExplanation_1_set_tenant" BEFORE INSERT OR UPDATE ON "BudgetLineExplanation"
  FOR EACH ROW EXECUTE FUNCTION "set_tenant_from_parent"('MonthlyReport', 'monthlyReportId');
CREATE TRIGGER "BudgetLineExplanation_3_keep" BEFORE UPDATE ON "BudgetLineExplanation"
  FOR EACH ROW EXECUTE FUNCTION "forbid_reparent"('monthlyReportId', 'budgetLineId', 'workspaceId');

-- The line is one of the month's engagement's, and only a closed month's explanations are written or changed: a draft
-- is not counted yet, and a submitted month's were printed on its signed form. (Deleting is not held back, so a month
-- or a line that goes takes its explanations with it.)
CREATE OR REPLACE FUNCTION "budget_line_explanation_closed_month"() RETURNS trigger AS $$
DECLARE
  month_status TEXT;
  month_engagement TEXT;
BEGIN
  SELECT "status", "engagementId" INTO month_status, month_engagement
    FROM "MonthlyReport" WHERE "id" = NEW."monthlyReportId";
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
CREATE TRIGGER "BudgetLineExplanation_4_closed_month" BEFORE INSERT OR UPDATE ON "BudgetLineExplanation"
  FOR EACH ROW EXECUTE FUNCTION "budget_line_explanation_closed_month"();

-- Row-level security: the workspace's members read; writes stay inside the workspace (owners and bookkeepers, in the
-- application).
ALTER TABLE "BudgetLineExplanation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "BudgetLineExplanation" FOR SELECT
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_insert" ON "BudgetLineExplanation" FOR INSERT
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_update" ON "BudgetLineExplanation" FOR UPDATE
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]))
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_delete" ON "BudgetLineExplanation" FOR DELETE
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
