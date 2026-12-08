-- Issue #156: award documents emailed to the workspace's receipts address, with "award" in the subject, create a new
-- engagement straight away, marked for review. Columns and one check only; nothing is dropped.

-- 1. An email can be award documents: kept on its row the first time, so a retry or Run again takes the same path.
ALTER TABLE "InboundReceipt" DROP CONSTRAINT "InboundReceipt_intendedKind_check";
ALTER TABLE "InboundReceipt" ADD CONSTRAINT "InboundReceipt_intendedKind_check"
  CHECK ("intendedKind" IS NULL OR "intendedKind" IN
    ('receipt', 'timesheet', 'payroll-register', 'paystub', 'bank-statement', 'payroll-details', 'award'));

-- 2. How many times each attachment failed to save, by the provider's attachment id, and the budget read from them, under
-- "budget". One that fails a third time (or is refused once) is left out of the engagement and flagged on it, with what to
-- do next; the rest of the email carries on.
ALTER TABLE "InboundReceipt"
  ADD COLUMN "attachmentFailures" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "InboundReceipt" ADD CONSTRAINT "InboundReceipt_attachmentFailures_check"
  CHECK (jsonb_typeof("attachmentFailures") = 'object');

-- 3. What the person reviewing an engagement made from an email must check: a list of flags (a field not found or
-- unsure, a document not read or left out, no budget found). Null for every engagement made on screen, and once someone
-- marks it reviewed (who and when are in the access log).
ALTER TABLE "Engagement" ADD COLUMN "setupReview" JSONB;
ALTER TABLE "Engagement" ADD CONSTRAINT "Engagement_setupReview_check"
  CHECK ("setupReview" IS NULL OR jsonb_typeof("setupReview") = 'array');
