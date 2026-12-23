-- Shared links (GitHub issue #236): an owner shares chosen transactions of an engagement's final report with one
-- named person who is not a user (an outside auditor, a grantor). The person opens the link with a code emailed to
-- them; nothing else of the workspace is theirs to see.
--
--   ShareLink        the link: who it is for, the transactions chosen (as they were), when it ends or was turned off.
--                    The link's address carries a random token; only its SHA-256 is kept.
--   ShareLinkAccess  one emailed code, and the session it opened once entered (hashes only).
--
-- A request that opens a link sets app.workspace_ids to the link's workspace and app.shared_link to the link's id,
-- with no app.user_id. Every table already admits that request to READ the workspace's rows (the "member" policies);
-- the API keeps what it answers to the link's own transactions. So that a mistake in the API cannot WRITE anything
-- from such a request, every other table gets restrictive policies that refuse any insert, update or delete while
-- app.shared_link is set (below). The request writes only its own ShareLinkAccess rows and its DataAccessLog lines.

CREATE TABLE "ShareLink" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "engagementId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "recipientName" TEXT NOT NULL,
    "recipientEmail" TEXT NOT NULL,
    "dateFrom" DATE NOT NULL,
    "dateTo" DATE NOT NULL,
    -- The transactions chosen, as they were when the link was made: [{ key, period, date, payee, ref, amount }].
    "items" JSONB NOT NULL,
    "personalDocuments" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdByEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "turnedOffAt" TIMESTAMP(3),
    "turnedOffByEmail" TEXT,
    CONSTRAINT "ShareLink_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ShareLink_token_check" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "ShareLink_name_check" CHECK (char_length("recipientName") BETWEEN 1 AND 200),
    CONSTRAINT "ShareLink_email_check" CHECK (char_length("recipientEmail") BETWEEN 3 AND 320),
    CONSTRAINT "ShareLink_dates_check" CHECK ("dateFrom" <= "dateTo"),
    CONSTRAINT "ShareLink_items_check" CHECK (jsonb_typeof("items") = 'array' AND jsonb_array_length("items") > 0)
);
CREATE UNIQUE INDEX "ShareLink_tokenHash_key" ON "ShareLink"("tokenHash");
CREATE INDEX "ShareLink_engagementId_idx" ON "ShareLink"("engagementId");
CREATE INDEX "ShareLink_workspaceId_idx" ON "ShareLink"("workspaceId");
ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_engagementId_fkey" FOREIGN KEY ("engagementId")
  REFERENCES "Engagement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ShareLinkAccess" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "codeExpiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sessionHash" TEXT,
    "sessionStartedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    CONSTRAINT "ShareLinkAccess_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ShareLinkAccess_code_check" CHECK ("codeHash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "ShareLinkAccess_session_check" CHECK ("sessionHash" IS NULL OR "sessionHash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "ShareLinkAccess_attempts_check" CHECK ("attempts" BETWEEN 0 AND 5)
);
CREATE UNIQUE INDEX "ShareLinkAccess_sessionHash_key" ON "ShareLinkAccess"("sessionHash");
CREATE INDEX "ShareLinkAccess_linkId_createdAt_idx" ON "ShareLinkAccess"("linkId", "createdAt");
CREATE INDEX "ShareLinkAccess_workspaceId_idx" ON "ShareLinkAccess"("workspaceId");
ALTER TABLE "ShareLinkAccess" ADD CONSTRAINT "ShareLinkAccess_linkId_fkey" FOREIGN KEY ("linkId")
  REFERENCES "ShareLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant: a link's workspace is its engagement's, an access's is its link's. Neither reparents.
CREATE TRIGGER "ShareLink_1_set_tenant" BEFORE INSERT OR UPDATE ON "ShareLink"
  FOR EACH ROW EXECUTE FUNCTION "set_tenant_from_parent"('Engagement', 'engagementId');
CREATE TRIGGER "ShareLink_3_keep" BEFORE UPDATE ON "ShareLink"
  FOR EACH ROW EXECUTE FUNCTION "forbid_reparent"('engagementId', 'workspaceId');
CREATE TRIGGER "ShareLinkAccess_1_set_tenant" BEFORE INSERT OR UPDATE ON "ShareLinkAccess"
  FOR EACH ROW EXECUTE FUNCTION "set_tenant_from_parent"('ShareLink', 'linkId');
CREATE TRIGGER "ShareLinkAccess_3_keep" BEFORE UPDATE ON "ShareLinkAccess"
  FOR EACH ROW EXECUTE FUNCTION "forbid_reparent"('linkId', 'workspaceId');

-- What a link is for, once made, never changes: only its end date (Extend) and its turning off.
CREATE FUNCTION "share_link_kept"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."tokenHash" IS DISTINCT FROM OLD."tokenHash"
     OR NEW."recipientName" IS DISTINCT FROM OLD."recipientName"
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
CREATE TRIGGER "ShareLink_5_kept" BEFORE UPDATE ON "ShareLink"
  FOR EACH ROW EXECUTE FUNCTION "share_link_kept"();

-- ── The request that opens a link ────────────────────────────────────────────

-- The link the request is opening, or null. Only beside no person: a signed-in caller's request never has it.
CREATE FUNCTION "app_shared_link_id"() RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN "app_user_id"() IS NULL THEN NULLIF(current_setting('app.shared_link', true), '') END
$$;

-- Finds a link by its token's hash, before the request knows the link's workspace: the link's id and workspace only.
CREATE FUNCTION "share_link_find"(token_hash TEXT) RETURNS TABLE ("id" TEXT, "workspaceId" TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l."id", l."workspaceId" FROM "ShareLink" l WHERE l."tokenHash" = token_hash
$$;
REVOKE ALL ON FUNCTION "share_link_find"(TEXT) FROM PUBLIC;

-- ── Policies ─────────────────────────────────────────────────────────────────
-- A link is its workspace's owners' to make, read, extend and turn off; the request opening it reads it alone.
-- Removed only with its engagement (a cascade, which policies do not hold back).
ALTER TABLE "ShareLink" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "ShareLink" FOR SELECT
  USING ("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[])
    OR ("id" = (SELECT "app_shared_link_id"()) AND "workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[])));
CREATE POLICY "tenant_insert" ON "ShareLink" FOR INSERT
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[])
    AND "createdById" = (SELECT "app_user_id"()));
CREATE POLICY "tenant_update" ON "ShareLink" FOR UPDATE
  USING ("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[]))
  WITH CHECK ("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_delete" ON "ShareLink" FOR DELETE USING (false);

-- Codes and sessions are the opening request's own; owners read them (when a link was last opened).
ALTER TABLE "ShareLinkAccess" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "ShareLinkAccess" FOR SELECT
  USING ("workspaceId" = ANY ((SELECT "app_owned_workspace_ids"())::TEXT[])
    OR ("linkId" = (SELECT "app_shared_link_id"()) AND "workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[])));
CREATE POLICY "tenant_insert" ON "ShareLinkAccess" FOR INSERT
  WITH CHECK ("linkId" = (SELECT "app_shared_link_id"()) AND "workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_update" ON "ShareLinkAccess" FOR UPDATE
  USING ("linkId" = (SELECT "app_shared_link_id"()) AND "workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]))
  WITH CHECK ("linkId" = (SELECT "app_shared_link_id"()) AND "workspaceId" = ANY ((SELECT "app_workspace_ids"())::TEXT[]));
CREATE POLICY "tenant_delete" ON "ShareLinkAccess" FOR DELETE USING (false);

-- Read only, everywhere else: while a request opens a link, no table but its own accesses and the access log takes a
-- write. A table added later gets the same three policies (CLAUDE.md, "Tenant isolation").
DO $$
DECLARE t TEXT;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
       AND c.relname NOT IN ('ShareLinkAccess', 'DataAccessLog')
  LOOP
    EXECUTE format('CREATE POLICY "shared_link_no_insert" ON %I AS RESTRICTIVE FOR INSERT WITH CHECK ((SELECT "app_shared_link_id"()) IS NULL)', t);
    EXECUTE format('CREATE POLICY "shared_link_no_update" ON %I AS RESTRICTIVE FOR UPDATE USING ((SELECT "app_shared_link_id"()) IS NULL)', t);
    EXECUTE format('CREATE POLICY "shared_link_no_delete" ON %I AS RESTRICTIVE FOR DELETE USING ((SELECT "app_shared_link_id"()) IS NULL)', t);
  END LOOP;
END $$;
