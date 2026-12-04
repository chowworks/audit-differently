-- Budget modifications (GitHub issue #93): a draft counts nowhere, the new lines it adds included. Until now a
-- draft's new line was a BudgetLine created at approved $0 the moment the draft was written, so it showed on the
-- budget before the funder's approval was attached, stayed behind when the draft was discarded, and was created
-- again each time the draft was changed. A draft's new line is now kept on the modification line itself (its name
-- and monthly report line) with no budget line; saving the modification creates the budget line at approved $0
-- and points the modification line at it. A saved modification's every line names a budget line (the application
-- saves it that way; the CHECK keeps each line one or the other).

ALTER TABLE "BudgetModificationLine" ALTER COLUMN "budgetLineId" DROP NOT NULL;
ALTER TABLE "BudgetModificationLine" ADD COLUMN "newName" TEXT;
ALTER TABLE "BudgetModificationLine" ADD COLUMN "newReportLine" TEXT;
ALTER TABLE "BudgetModificationLine" ADD CONSTRAINT "BudgetModificationLine_line_or_new_check" CHECK (
  ("budgetLineId" IS NOT NULL AND "newName" IS NULL AND "newReportLine" IS NULL)
  OR ("budgetLineId" IS NULL AND char_length(btrim("newName")) BETWEEN 1 AND 200 AND "newReportLine" IS NOT NULL)
);
