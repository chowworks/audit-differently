-- #204: the records a check compared (a receipt and its ledger line, the expenses charged twice, a bill's shares), so its
-- dialog links each one. Written with the check by the rules; empty on every other check.
ALTER TABLE "Check" ADD COLUMN "records" JSONB;
