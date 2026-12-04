-- Budget modifications (GitHub issue #93): the database guards PR #157's review asked for. Migration
-- 20261202000100 is applied, so they are added here.

-- 1. The funder's approval document. Its link was ON DELETE SET NULL, which on a SAVED modification is an update
-- the append-only trigger (and the saved-has-document CHECK) refuses: deleting an engagement with a saved
-- modification failed after its stored files were already gone, since the engagement's documents are deleted
-- before the engagement. The link now refuses at commit instead: deleting the engagement takes its modifications
-- with it in the same transaction, so nothing is left pointing at the document by then, while removing a saved
-- modification's document on its own is still refused. (The API clears it from a draft first, and refuses it in
-- plain words for a saved one.)
ALTER TABLE "BudgetModification" DROP CONSTRAINT "BudgetModification_documentId_fkey";
ALTER TABLE "BudgetModification" ADD CONSTRAINT "BudgetModification_documentId_fkey" FOREIGN KEY ("documentId")
  REFERENCES "Document"("id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- 2. The document is of the modification's own workspace, as for every other link to a document: a foreign key
-- alone accepts another workspace's id, because constraint checks are not subject to the policies. Named _2_ so it
-- runs after _1_set_tenant has set the workspace; a draft with no document yet is not checked.
CREATE TRIGGER "BudgetModification_2_document_workspace" BEFORE INSERT OR UPDATE ON "BudgetModification"
  FOR EACH ROW WHEN (NEW."documentId" IS NOT NULL) EXECUTE FUNCTION "document_same_workspace"();

-- 3. A modification line changes a budget line of the modification's own engagement: not another workspace's, and
-- not another engagement's in the same workspace. SECURITY DEFINER so another workspace's line is seen, and
-- refused for what it is. A line with no budget line is left to the column's own rules.
CREATE FUNCTION "budget_modification_line_same_engagement"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."budgetLineId" IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "BudgetLine" b JOIN "BudgetModification" m ON m."engagementId" = b."engagementId"
    WHERE b."id" = NEW."budgetLineId" AND m."id" = NEW."modificationId"
  ) THEN
    RAISE EXCEPTION 'Budget line % is not on this modification''s engagement', NEW."budgetLineId"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "budget_modification_line_same_engagement"() FROM PUBLIC;
CREATE TRIGGER "BudgetModificationLine_2_budget_line_engagement" BEFORE INSERT OR UPDATE ON "BudgetModificationLine"
  FOR EACH ROW EXECUTE FUNCTION "budget_modification_line_same_engagement"();

-- 4. A saved modification's lines are append-only too: no line added, changed or removed once it is saved. The
-- modification is locked FOR SHARE, so a write racing its save waits for the save and is then refused. Two deletes
-- still pass: a line whose modification is already gone (a draft discarded, its lines cascading), and every line
-- of an engagement being deleted. Deleting an engagement removes its budget lines before its modifications (the
-- older link goes first), so a saved modification's lines go while it still exists; its engagement is gone by then.
-- A budget line with a saved modification's lines can therefore not be deleted on its own.
CREATE FUNCTION "budget_modification_line_draft_only"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s TEXT;
  e TEXT;
BEGIN
  SELECT "status", "engagementId" INTO s, e FROM "BudgetModification"
  WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."modificationId" ELSE NEW."modificationId" END
  FOR SHARE;
  IF s = 'saved' AND NOT (TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "Engagement" WHERE "id" = e)) THEN
    RAISE EXCEPTION 'a saved budget modification''s lines cannot be changed' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "budget_modification_line_draft_only"() FROM PUBLIC;
CREATE TRIGGER "BudgetModificationLine_5_draft_only" BEFORE INSERT OR UPDATE OR DELETE ON "BudgetModificationLine"
  FOR EACH ROW EXECUTE FUNCTION "budget_modification_line_draft_only"();
