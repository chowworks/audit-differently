-- When the month's checks last ran (#116): the Cost Rule Check dialog says "Checked again today at 2:17 PM", so a person
-- sees that a change checks the month again by itself. Set by every check run, with no other change to the month (its
-- updatedAt is left alone: the payroll plan reads it). Null until the month's checks next run. Add-only.
ALTER TABLE "MonthlyReport" ADD COLUMN "checksRanAt" TIMESTAMP(3);
