-- A funder's monitor (#237) must never read participants' eligibility records or enrollment forms, at the database
-- level or through the API. Migration 20261231001300 put ParticipantDocument in the monitor-readable set (with an
-- unqualified "participantId" that resolved to Participant.participantId) and left Document without a monitor_reads
-- policy. Deny monitors ParticipantDocument outright, deny eligibility-record and enrollment-form Document rows, and
-- require ExpenseDocument and WexPaymentDocument links to point to a Document row the monitor can read.
SET lock_timeout = '10s';

DROP POLICY "monitor_reads" ON "ParticipantDocument";
CREATE POLICY "monitor_reads" ON "ParticipantDocument" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL);

CREATE POLICY "monitor_reads" ON "Document" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR "kind" NOT IN ('eligibility-record', 'enrollment-form'));

DROP POLICY "monitor_reads" ON "ExpenseDocument";
CREATE POLICY "monitor_reads" ON "ExpenseDocument" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR (
      EXISTS (SELECT 1 FROM "Expense" e WHERE e."id" = "ExpenseDocument"."expenseId")
      AND EXISTS (SELECT 1 FROM "Document" d WHERE d."id" = "ExpenseDocument"."documentId")
    ));

DROP POLICY "monitor_reads" ON "WexPaymentDocument";
CREATE POLICY "monitor_reads" ON "WexPaymentDocument" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR (
      EXISTS (SELECT 1 FROM "WexPayment" w WHERE w."id" = "WexPaymentDocument"."wexPaymentId")
      AND EXISTS (SELECT 1 FROM "Document" d WHERE d."id" = "WexPaymentDocument"."documentId")
    ));
