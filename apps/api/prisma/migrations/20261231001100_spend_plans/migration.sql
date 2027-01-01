-- Spend plans (GitHub issue #233): how much of a budget line the team expects to have spent by the end of each month
-- of the award, set on the burn rate page by dragging the plan line. One row per budget line, at most. It changes only
-- the burn rate page (the pace marker, the forecast and the explanations' drafts): never the approved budget, the
-- funder's form, the month page or the checks.
--
-- `months` holds each month's planned spending, {"2026-07": 8000, ...}, as saved; `total` is the line's approved amount
-- when it was saved. When a budget modification changes that amount, each month keeps its share of the new amount (the
-- reader scales it), so a saved plan never stops counting.

CREATE TABLE "SpendPlan" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "budgetLineId" TEXT NOT NULL,
    "months" JSONB NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "savedByEmail" TEXT NOT NULL,
    CONSTRAINT "SpendPlan_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SpendPlan_months_check" CHECK (jsonb_typeof("months") = 'object'),
    CONSTRAINT "SpendPlan_total_check" CHECK ("total" >= 0)
);
CREATE UNIQUE INDEX "SpendPlan_budgetLineId_key" ON "SpendPlan"("budgetLineId");
CREATE INDEX "SpendPlan_workspaceId_idx" ON "SpendPlan"("workspaceId");
ALTER TABLE "SpendPlan" ADD CONSTRAINT "SpendPlan_budgetLineId_fkey"
  FOREIGN KEY ("budgetLineId") REFERENCES "BudgetLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant: the budget line's workspace. The line never changes once written.
CREATE TRIGGER "SpendPlan_1_set_tenant" BEFORE INSERT OR UPDATE ON "SpendPlan"
  FOR EACH ROW EXECUTE FUNCTION "set_tenant_from_parent"('BudgetLine', 'budgetLineId');
CREATE TRIGGER "SpendPlan_3_keep" BEFORE UPDATE ON "SpendPlan"
  FOR EACH ROW EXECUTE FUNCTION "forbid_reparent"('budgetLineId', 'workspaceId');

-- Row-level security: the workspace's members read; writes stay inside the workspace (owners and bookkeepers, in the
-- application).
ALTER TABLE "SpendPlan" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "SpendPlan" FOR SELECT
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_insert" ON "SpendPlan" FOR INSERT
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_update" ON "SpendPlan" FOR UPDATE
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]))
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_delete" ON "SpendPlan" FOR DELETE
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));

-- Read only while a shared link is open, as every other table (20261222000100_shared_links).
CREATE POLICY "shared_link_no_insert" ON "SpendPlan" AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_update" ON "SpendPlan" AS RESTRICTIVE FOR UPDATE
  USING ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_delete" ON "SpendPlan" AS RESTRICTIVE FOR DELETE
  USING ((SELECT "app_shared_link_id"()) IS NULL);
