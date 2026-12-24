-- Shared links (#236): Resend (Chow, 2026-12-22). An owner emails the person a fresh link: its token, so its hash,
-- is replaced and the old address stops working at once. Only the token's hash and the end date change; the person and
-- the transactions stay as shared, and a link turned off stays off.
CREATE OR REPLACE FUNCTION "share_link_kept"() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."recipientName" IS DISTINCT FROM OLD."recipientName"
     OR NEW."recipientEmail" IS DISTINCT FROM OLD."recipientEmail"
     OR NEW."dateFrom" IS DISTINCT FROM OLD."dateFrom"
     OR NEW."dateTo" IS DISTINCT FROM OLD."dateTo"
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
