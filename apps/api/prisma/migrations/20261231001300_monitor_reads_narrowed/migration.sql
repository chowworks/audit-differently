-- The second wall for a funder's monitor (#237), for every table below the workspace: migration 20261231000900
-- narrowed five, and the rest still answered a monitor's request with the whole workspace's rows. A monitor's page was
-- never showing them; this keeps a mistake in the API from doing it.
--
-- Left as they are: "Workspace" and "Document" (the API narrows them to what the page shows) and the platform's own
-- tables, which hold no workspace's records.
SET lock_timeout = '10s';

-- ── What the page reads, narrowed to the one engagement and its submitted months ─────────────────────────────────────
-- A parent is looked up under its own "monitor_reads" policy, so a row is read only where its parent is.

-- An expense excluded from the grant (#116) is the organization's own.
DROP POLICY "monitor_reads" ON "Expense";
CREATE POLICY "monitor_reads" ON "Expense" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR (NOT "excludedFromGrant" AND EXISTS (SELECT 1 FROM "MonthlyReport" r WHERE r."id" = "monthlyReportId")));

-- The participants a submitted month pays; the rest of those enrolled are not in the report.
DROP POLICY "monitor_reads" ON "Participant";
CREATE POLICY "monitor_reads" ON "Participant" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR ("engagementId" = (SELECT "app_monitor_engagement_id"())
      AND EXISTS (SELECT 1 FROM "WexPayment" w WHERE w."participantId" = "Participant"."id")));

CREATE POLICY "monitor_reads" ON "ExpenseDocument" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR EXISTS (SELECT 1 FROM "Expense" e WHERE e."id" = "expenseId"));
CREATE POLICY "monitor_reads" ON "WexPaymentDocument" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR EXISTS (SELECT 1 FROM "WexPayment" w WHERE w."id" = "wexPaymentId"));
CREATE POLICY "monitor_reads" ON "ParticipantDocument" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR EXISTS (SELECT 1 FROM "Participant" p WHERE p."id" = "participantId"));

CREATE POLICY "monitor_reads" ON "BudgetLine" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL OR "engagementId" = (SELECT "app_monitor_engagement_id"()));
-- Drafts of this engagement too: a file only a draft holds is told apart by it, and kept from the page.
CREATE POLICY "monitor_reads" ON "BudgetModification" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL OR "engagementId" = (SELECT "app_monitor_engagement_id"()));
CREATE POLICY "monitor_reads" ON "BudgetModificationLine" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR EXISTS (SELECT 1 FROM "BudgetModification" m WHERE m."id" = "modificationId" AND m."status" = 'saved'));

CREATE POLICY "monitor_reads" ON "BudgetLineExplanation" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR EXISTS (SELECT 1 FROM "MonthlyReport" r WHERE r."id" = "monthlyReportId"));
CREATE POLICY "monitor_reads" ON "ReportReopening" AS RESTRICTIVE FOR SELECT
  USING ((SELECT "app_monitor_engagement_id"()) IS NULL
    OR EXISTS (SELECT 1 FROM "MonthlyReport" r WHERE r."id" = "monthlyReportId"));

-- ── What the page never reads ────────────────────────────────────────────────────────────────────────────────────────
-- The team's working records, its people and its log. A monitor's own log line is written without being read back.
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'AccountMapping', 'BooksBill', 'BudgetFile', 'Check', 'DataAccessLog', 'DeletionRecord', 'ImportMapping',
    'InboundReceipt', 'LineAlias', 'MatchRunStat', 'Membership', 'MonitorEngagement', 'PayrollDroppedDecision',
    'PayrollFileAiReading', 'PayrollMatchFile', 'PayrollMatchRun', 'PayrollPayLine', 'ShareLink', 'ShareLinkAccess',
    'StaffAssignment', 'StaffHours', 'StaffMember', 'StaffPayProof', 'Suggestion', 'TermsAcceptance', 'User'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY "monitor_reads" ON %I AS RESTRICTIVE FOR SELECT USING ((SELECT "app_monitor_engagement_id"()) IS NULL)',
      t);
  END LOOP;
END $$;
