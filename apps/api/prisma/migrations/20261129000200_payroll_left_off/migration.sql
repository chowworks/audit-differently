-- The kinds of payroll the workspace's payroll match charged on the month but wrote no line for, because no budget line
-- held that kind when it saved (#146). Once a line holds one of them, the month is blocked until it is matched again.
-- Months matched before this column existed start empty: what their match left off was not kept.
ALTER TABLE "MonthlyReport" ADD COLUMN "payrollLeftOff" TEXT[] NOT NULL DEFAULT '{}';
