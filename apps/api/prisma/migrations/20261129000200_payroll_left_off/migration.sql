-- The kinds of payroll the workspace's payroll match charged on the month but wrote no line for, because no budget line
-- held that kind when it saved (#146). Once a line holds one of them, the month is blocked until it is matched again.
-- Months matched before this column existed start empty: what their match left off was not kept.
ALTER TABLE "MonthlyReport" ADD COLUMN "payrollLeftOff" TEXT[] NOT NULL DEFAULT '{}';

-- Whether the month's payroll match is out of date (#146): set when Map Payroll Budget Line Items or a budget change moves
-- a kind of payroll the match handled, cleared only by matching the month again with payroll details. Kept on the month,
-- never worked out from its lines, so removing a line or a first match of a locked month never changes it (review of #152).
ALTER TABLE "MonthlyReport" ADD COLUMN "payrollRematchNeeded" BOOLEAN NOT NULL DEFAULT false;
