-- An expense excluded from the grant (#116, the cost rule check's Exclude it): the organization pays for it, so it counts
-- on no budget line, total, funder's form, audit package or shared link, and an auditor never gets it. It stays on its
-- month for the owners and bookkeepers, at $0 charged. Set and cleared only by a decision on its cost rule check, on a
-- draft month (the ledger trigger refuses an expense write on a closed or submitted one). Add-only.
ALTER TABLE "Expense" ADD COLUMN "excludedFromGrant" BOOLEAN NOT NULL DEFAULT false;
