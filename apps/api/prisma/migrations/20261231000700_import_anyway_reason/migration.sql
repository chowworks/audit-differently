-- Import transactions: a possible duplicate of a line Month End Close saved is imported only with the person's reason
-- (2026-12-30), kept on the line it writes so the month's duplicate check shows it explained. Add-only.
ALTER TABLE "Expense" ADD COLUMN "duplicateReason" TEXT;
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_duplicateReason_check"
  CHECK ("duplicateReason" IS NULL OR char_length("duplicateReason") BETWEEN 1 AND 500);
