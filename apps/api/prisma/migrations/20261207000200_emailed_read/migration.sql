-- Issue #156: what the AI read from emailed award documents, kept on the engagement it made, so its owners and
-- bookkeepers see where each value came from (the file, the page, the words), which the AI was unsure of, and which it
-- read but could not use. Each value it read, with its source; null for every engagement made on screen. Kept after
-- the setup is marked reviewed. A column and its check only.
ALTER TABLE "Engagement" ADD COLUMN "emailedRead" JSONB;
ALTER TABLE "Engagement" ADD CONSTRAINT "Engagement_emailedRead_check"
  CHECK ("emailedRead" IS NULL OR jsonb_typeof("emailedRead") = 'array');
