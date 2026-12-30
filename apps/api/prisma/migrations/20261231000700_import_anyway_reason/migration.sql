-- A possible duplicate (2026-12-30): a new expense line with the same day and amount as one already on the month, in
-- Import transactions and Month End Close alike. It is kept only with the person's reason, written on the line so the
-- month's duplicate check shows it explained. Month End Close keeps the owner's reason with the bill's other choices
-- until Save. Add-only.
ALTER TABLE "Expense" ADD COLUMN "duplicateReason" TEXT;
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_duplicateReason_check"
  CHECK ("duplicateReason" IS NULL OR char_length("duplicateReason") BETWEEN 1 AND 500);

ALTER TABLE "BooksBill" ADD COLUMN "duplicateReason" TEXT;
ALTER TABLE "BooksBill" ADD CONSTRAINT "BooksBill_duplicateReason_check"
  CHECK ("duplicateReason" IS NULL OR char_length("duplicateReason") BETWEEN 1 AND 500);
