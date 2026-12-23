-- Issue #14: which shared rule sets apply to an engagement, and the award's own terms (rule set 7).
-- Add-only, safe defaults.
ALTER TABLE "Engagement" ADD COLUMN "ruleSets" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Engagement" ADD COLUMN "awardTerms" JSONB NOT NULL DEFAULT '{}'::jsonb;
