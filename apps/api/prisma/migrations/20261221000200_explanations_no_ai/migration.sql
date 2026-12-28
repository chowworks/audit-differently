-- Budget line explanations (#115): the app writes each line's draft from its transactions, with no AI (owner's
-- decision, 2026-12-21), so nothing is ever drafted by an AI and the flag goes. Add-only otherwise.
ALTER TABLE "BudgetLineExplanation" DROP COLUMN "draftedByAi";
