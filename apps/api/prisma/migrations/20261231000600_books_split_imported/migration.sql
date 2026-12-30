-- Import transactions keeps a books export's split on the expense it writes (owner's decision, 2026-12-29): that line
-- has no books key (Month End Close's), so the split no longer needs one. Still a JSON object. Widens only.
ALTER TABLE "Expense" DROP CONSTRAINT "Expense_booksSplit_check";
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_booksSplit_check"
  CHECK ("booksSplit" IS NULL OR jsonb_typeof("booksSplit") = 'object');
