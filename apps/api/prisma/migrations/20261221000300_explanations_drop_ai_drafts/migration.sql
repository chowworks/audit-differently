-- Budget line explanations (#115): the drafts an AI wrote before the app drafted them itself (20261221000200). A
-- person's explanation is confirmed as it is saved, so an unconfirmed row can only be one of those drafts: never
-- printed, and now shown in place of the app's own draft. They go.
DELETE FROM "BudgetLineExplanation" WHERE "confirmedAt" IS NULL;
