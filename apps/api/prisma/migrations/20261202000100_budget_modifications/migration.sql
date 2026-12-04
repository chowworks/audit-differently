-- Budget modifications (GitHub issue #93): a funder-approved change to an engagement's approved budget.
-- The approved budget (BudgetLine.amount) is NEVER overwritten. The current (revised) budget is the approved
-- amount plus the deltas of every SAVED modification. A draft counts nowhere until it is saved; saving needs
-- the funder's approval document attached (the CHECK below and the application). A saved modification is
-- append-only (trigger BudgetModification_5_saved_kept): to change the budget again, add another modification.
--
-- A modification belongs to its engagement (cascade). Each modification line is a signed change to one budget
-- line; adding a new budget line is a line against a BudgetLine created at approved $0, so expenses can map to
-- it and the keep-the-row / alias / payroll rules still hold.

CREATE TABLE "BudgetModification" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "engagementId" TEXT NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "documentId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "savedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdByEmail" TEXT NOT NULL,
    CONSTRAINT "BudgetModification_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BudgetModification_status_check" CHECK ("status" IN ('draft', 'saved')),
    CONSTRAINT "BudgetModification_description_check" CHECK (char_length("description") BETWEEN 1 AND 2000),
    -- A saved modification must name its funder approval document.
    CONSTRAINT "BudgetModification_saved_has_document" CHECK ("status" = 'draft' OR "documentId" IS NOT NULL)
);
CREATE INDEX "BudgetModification_engagementId_idx" ON "BudgetModification"("engagementId");
CREATE INDEX "BudgetModification_workspaceId_idx" ON "BudgetModification"("workspaceId");
ALTER TABLE "BudgetModification" ADD CONSTRAINT "BudgetModification_engagementId_fkey" FOREIGN KEY ("engagementId")
  REFERENCES "Engagement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BudgetModification" ADD CONSTRAINT "BudgetModification_documentId_fkey" FOREIGN KEY ("documentId")
  REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "BudgetModificationLine" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "modificationId" TEXT NOT NULL,
    "budgetLineId" TEXT NOT NULL,
    "delta" DECIMAL(12, 2) NOT NULL,
    CONSTRAINT "BudgetModificationLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BudgetModificationLine_delta_check" CHECK ("delta" <> 0)
);
CREATE UNIQUE INDEX "BudgetModificationLine_modificationId_budgetLineId_key"
  ON "BudgetModificationLine"("modificationId", "budgetLineId");
CREATE INDEX "BudgetModificationLine_budgetLineId_idx" ON "BudgetModificationLine"("budgetLineId");
CREATE INDEX "BudgetModificationLine_workspaceId_idx" ON "BudgetModificationLine"("workspaceId");
ALTER TABLE "BudgetModificationLine" ADD CONSTRAINT "BudgetModificationLine_modificationId_fkey" FOREIGN KEY ("modificationId")
  REFERENCES "BudgetModification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BudgetModificationLine" ADD CONSTRAINT "BudgetModificationLine_budgetLineId_fkey" FOREIGN KEY ("budgetLineId")
  REFERENCES "BudgetLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant: a modification's workspace is its engagement's; a line's is its modification's. Neither reparents.
CREATE TRIGGER "BudgetModification_1_set_tenant" BEFORE INSERT OR UPDATE ON "BudgetModification"
  FOR EACH ROW EXECUTE FUNCTION "set_tenant_from_parent"('Engagement', 'engagementId');
CREATE TRIGGER "BudgetModification_3_keep" BEFORE UPDATE ON "BudgetModification"
  FOR EACH ROW EXECUTE FUNCTION "forbid_reparent"('engagementId', 'workspaceId');
CREATE TRIGGER "BudgetModificationLine_1_set_tenant" BEFORE INSERT OR UPDATE ON "BudgetModificationLine"
  FOR EACH ROW EXECUTE FUNCTION "set_tenant_from_parent"('BudgetModification', 'modificationId');
CREATE TRIGGER "BudgetModificationLine_3_keep" BEFORE UPDATE ON "BudgetModificationLine"
  FOR EACH ROW EXECUTE FUNCTION "forbid_reparent"('modificationId', 'workspaceId');

-- A saved modification is append-only: no further change through the API. The save itself (draft -> saved) is
-- allowed because OLD.status is still 'draft' when it runs.
CREATE OR REPLACE FUNCTION "budget_modification_saved_kept"() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'saved' THEN
    RAISE EXCEPTION 'a saved budget modification cannot be changed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
REVOKE ALL ON FUNCTION "budget_modification_saved_kept"() FROM PUBLIC;
CREATE TRIGGER "BudgetModification_5_saved_kept" BEFORE UPDATE ON "BudgetModification"
  FOR EACH ROW EXECUTE FUNCTION "budget_modification_saved_kept"();

-- Row-level security. The workspace's members read; writes stay inside the workspace (owner/bookkeeper is
-- enforced in the application). A saved modification is kept: its update is blocked by the trigger above, and a
-- delete is allowed only while it is a draft -- a saved one goes only when its engagement is deleted, which
-- runs as the table owner and so is not held back by the delete policy.
ALTER TABLE "BudgetModification" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "BudgetModification" FOR SELECT
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_insert" ON "BudgetModification" FOR INSERT
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[])
    AND "createdById" = (SELECT "app_user_id"()));
CREATE POLICY "tenant_update" ON "BudgetModification" FOR UPDATE
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]))
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_delete" ON "BudgetModification" FOR DELETE
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]) AND "status" = 'draft');

ALTER TABLE "BudgetModificationLine" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "BudgetModificationLine" FOR SELECT
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_insert" ON "BudgetModificationLine" FOR INSERT
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_update" ON "BudgetModificationLine" FOR UPDATE
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]))
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_delete" ON "BudgetModificationLine" FOR DELETE
  USING ("workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
