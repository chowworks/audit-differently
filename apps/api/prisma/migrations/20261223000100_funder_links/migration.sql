-- Funder links (GitHub issue #237, phase 1): a second kind of shared link. A link of kind 'funder' covers months the
-- owner picked (every transaction on them, and the funder's form of each) instead of chosen transactions. Everything
-- else is the shared link's (migration 20261222000100): its token, codes, policies and the read-only rule.
-- Links already made are of kind 'transactions'.
ALTER TABLE "ShareLink"
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'transactions',
  ADD COLUMN "months" TEXT[] NOT NULL DEFAULT '{}';

-- A link holds transactions or months, by its kind: never both, never neither.
ALTER TABLE "ShareLink" DROP CONSTRAINT "ShareLink_items_check";
ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_holds_check" CHECK (
  jsonb_typeof("items") = 'array' AND (
    ("kind" = 'transactions' AND jsonb_array_length("items") > 0 AND cardinality("months") = 0)
    OR ("kind" = 'funder' AND jsonb_array_length("items") = 0 AND cardinality("months") > 0
      AND array_to_string("months", ',', '?') ~ '^[0-9]{4}-(0[1-9]|1[0-2])(,[0-9]{4}-(0[1-9]|1[0-2]))*$')
  )
);

-- What a link is for never changes: its kind and months neither.
CREATE OR REPLACE FUNCTION "share_link_kept"() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."recipientName" IS DISTINCT FROM OLD."recipientName"
     OR NEW."recipientEmail" IS DISTINCT FROM OLD."recipientEmail"
     OR NEW."dateFrom" IS DISTINCT FROM OLD."dateFrom"
     OR NEW."dateTo" IS DISTINCT FROM OLD."dateTo"
     OR NEW."kind" IS DISTINCT FROM OLD."kind"
     OR NEW."months" IS DISTINCT FROM OLD."months"
     OR NEW."items" IS DISTINCT FROM OLD."items"
     OR NEW."personalDocuments" IS DISTINCT FROM OLD."personalDocuments"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
     OR NEW."createdByEmail" IS DISTINCT FROM OLD."createdByEmail"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'A shared link''s person and transactions cannot be changed' USING ERRCODE = '23514';
  END IF;
  IF OLD."turnedOffAt" IS NOT NULL THEN
    RAISE EXCEPTION 'A shared link that was turned off stays off' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "share_link_kept"() FROM PUBLIC;
