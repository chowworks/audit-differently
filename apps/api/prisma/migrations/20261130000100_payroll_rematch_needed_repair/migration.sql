-- Repair (#152): the review of #152 added "payrollRematchNeeded" to migration 20261129000200 after that migration had
-- already been applied to dev from the branch, so dev recorded it as applied and never got the column, and api-dev
-- stopped starting. Add it where it is missing; a database that ran the whole file (production) is unchanged.
-- Never edit a migration once any database has applied it: add a new one.
ALTER TABLE "MonthlyReport" ADD COLUMN IF NOT EXISTS "payrollRematchNeeded" BOOLEAN NOT NULL DEFAULT false;
