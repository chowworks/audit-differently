-- Issue #96 (owner's decisions, 2026-12-23): the funders of an award, a short list on the engagement: each one's name,
-- place, contact, payment method and, when there are several, its award number, amount, percentage and indirect rate
-- (AwardFunder in packages/types/src/funders.ts; the API checks that the percentages total 100% and the amounts the
-- award's). Add-only: an empty list is one funder, as "funder" and "funderContact" name it, so no award changes. Both
-- stay, and hold the list's names and contacts in words. A column of Engagement, so its tenant policies already cover it.
ALTER TABLE "Engagement" ADD COLUMN "funders" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "Engagement" ADD CONSTRAINT "Engagement_funders_check"
  CHECK (CASE WHEN jsonb_typeof("funders") = 'array' THEN jsonb_array_length("funders") <= 10 ELSE false END);
