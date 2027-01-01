-- Issue #228: the app checks the official sources the rule sets cite every week, and a platform admin reviews what
-- changed in Admin tools → Rule sets. One row per source (its citation), holding the fingerprint of the saved copy and
-- what the last check found. No workspace and no personal data. Add-only.
CREATE TABLE "SourceWatch" (
  "citation" TEXT NOT NULL,
  "savedHash" TEXT,
  "savedAt" TIMESTAMP(3),
  "checkedAt" TIMESTAMP(3),
  "status" TEXT NOT NULL,
  "newHash" TEXT,
  "reason" TEXT,
  CONSTRAINT "SourceWatch_pkey" PRIMARY KEY ("citation"),
  CONSTRAINT "SourceWatch_status_check" CHECK ("status" IN ('unchanged', 'changed', 'could-not-check')),
  CONSTRAINT "SourceWatch_changed_check" CHECK (("status" = 'changed') = ("newHash" IS NOT NULL)),
  CONSTRAINT "SourceWatch_text_check" CHECK (char_length("citation") <= 100 AND char_length("reason") <= 300)
);

-- The weekly check (trusted work) adds rows and records what it found. A platform admin reads them and marks a change
-- reviewed. Nobody removes one.
ALTER TABLE "SourceWatch" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "SourceWatch" FOR SELECT USING ((SELECT "app_is_admin"()) OR (SELECT "app_is_system"()));
CREATE POLICY "tenant_insert" ON "SourceWatch" FOR INSERT WITH CHECK ((SELECT "app_is_system"()));
CREATE POLICY "tenant_update" ON "SourceWatch" FOR UPDATE
  USING ((SELECT "app_is_admin"()) OR (SELECT "app_is_system"()))
  WITH CHECK ((SELECT "app_is_admin"()) OR (SELECT "app_is_system"()));
CREATE POLICY "tenant_delete" ON "SourceWatch" FOR DELETE USING (false);
-- A request opening a shared link writes nothing here (migration 20261222000100).
CREATE POLICY "shared_link_no_insert" ON "SourceWatch" AS RESTRICTIVE FOR INSERT WITH CHECK ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_update" ON "SourceWatch" AS RESTRICTIVE FOR UPDATE USING ((SELECT "app_shared_link_id"()) IS NULL);
CREATE POLICY "shared_link_no_delete" ON "SourceWatch" AS RESTRICTIVE FOR DELETE USING ((SELECT "app_shared_link_id"()) IS NULL);

-- A saved copy is only ever replaced by a person, and only with the text the check found: the weekly check can never
-- accept a change by itself.
CREATE FUNCTION "source_watch_keep_saved"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."savedHash" IS NOT NULL AND NEW."savedHash" IS DISTINCT FROM OLD."savedHash"
    AND ("app_is_system"() OR NEW."savedHash" IS DISTINCT FROM OLD."newHash")
  THEN
    RAISE EXCEPTION 'A saved copy changes only when a person marks the change reviewed';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "source_watch_keep_saved"() FROM PUBLIC;
CREATE TRIGGER "SourceWatch_4_keep_saved" BEFORE UPDATE ON "SourceWatch"
  FOR EACH ROW EXECUTE FUNCTION "source_watch_keep_saved"();

-- Marking a source reviewed shows in the Admin change history.
ALTER TABLE "AdminAction" DROP CONSTRAINT "AdminAction_kind_check";
ALTER TABLE "AdminAction" ADD CONSTRAINT "AdminAction_kind_check"
  CHECK ("kind" IN ('email-run-again', 'source-reviewed'));

-- The copies saved on 2026-12-29, when the rules were last compared with their sources, so a change published since
-- then is flagged by the first check instead of becoming the saved copy. "checkedAt" is empty: each is due at once.
INSERT INTO "SourceWatch" ("citation", "savedHash", "savedAt", "status") VALUES
  ('2 CFR 200.307', '4de15472f052000f6e167e88254a70fa30c72088c02f421a726915fcdeddbbc1', '2026-12-29', 'unchanged'),
  ('2 CFR 200.317', '5f9d5f2738c9fa2abf0dd984033718608b03d4fd66c1040e12e2a884f2c23f0b', '2026-12-29', 'unchanged'),
  ('2 CFR 200.318', 'e7332eb9cb9cc625080a2c9e3bf2785e0b8d677cbeff9dbf64079afe0bfd91ba', '2026-12-29', 'unchanged'),
  ('2 CFR 200.319', '4794a9a26ecbc3ee70f9d1c8847d09864be0597d7f0e3f2964cf452470017a5c', '2026-12-29', 'unchanged'),
  ('2 CFR 200.320', 'f2cee96d947cb7863904733affd0876e8a30b71278372df54b8d30d4dad9db43', '2026-12-29', 'unchanged'),
  ('2 CFR 200.324', 'c5550dd58e76429a0590af935683e20815771cd1e771939dd5e651b9c1c80bb1', '2026-12-29', 'unchanged'),
  ('2 CFR 200.331', '92f5d96504b3f7b0054f5e94b2205c829631919593fbd86fbca84023c435329b', '2026-12-29', 'unchanged'),
  ('2 CFR 200.332', 'b6be5815bb022cf5187da94b0780fb5e3a7b700ead6603c2c8d56fcecd71ec2d', '2026-12-29', 'unchanged'),
  ('2 CFR 200.432', '8900b3ebb28173fd8405d29989c2407d12d366162938aaf1ef79f3c100474c8b', '2026-12-29', 'unchanged'),
  ('2 CFR 200.439', '61cd18ee29d7093cb25e6991663ae7767980408e881f0c0524e73e4e69076afa', '2026-12-29', 'unchanged'),
  ('2 CFR 200.475', 'f61b02c9142b1d643c7ec9378774aca67b6ed442905aff156e4e4a412e02f102', '2026-12-29', 'unchanged'),
  ('2 CFR 2900.1', 'e172825b6de63fbc9c8a06b7468001621e9d109b0aa57a1ce47dfa696752adc8', '2026-12-29', 'unchanged'),
  ('2 CFR 2900.10', '302085c8f2c616ba1352c71b3c830b2390c6e101c762cf7088bb6c94f322d215', '2026-12-29', 'unchanged'),
  ('2 CFR 2900.16', '17438b945cf786d6ff897dfbc69739ba72d492cee7767002a32efe8391a9c4ec', '2026-12-29', 'unchanged'),
  ('20 CFR 678.738', 'ad3133bdc5684a8e2b146c235188b7e942d70c65c30543cbae54b182ec41965c', '2026-12-29', 'unchanged'),
  ('20 CFR 683.200', 'ea6270282063a221073809a177567848fbf68401501cdc9f9864a0a29ca292f3', '2026-12-29', 'unchanged'),
  ('20 CFR 683.205', 'e76f4160d966682b1ecb6b317c7078fc831c339f9fd0c50264c6902201e1d00d', '2026-12-29', 'unchanged'),
  ('20 CFR 683.215', '23d6dcf7cb64c0055169acdd22614722aa629302828cc58cee764db74c96d579', '2026-12-29', 'unchanged'),
  ('21 Del. C. 2118', 'f1ff4e44b8f080020c68961a35249b3bbf5a702c35fe87ddb7c88b814d8cdd58', '2026-12-29', 'unchanged'),
  ('21 Del. C. 2902', '40f74f9cd30955f3ff791d2098414fa6f35f807895966104cbf868cbfc98eb1c', '2026-12-29', 'unchanged'),
  ('29 Del. C. 10003', '002113d45cdd173da84906106f1ff2cf64958c26184df09a2094478941be0c56', '2026-12-29', 'unchanged'),
  ('29 Del. C. 6902', '1972eb65cce3ff74e2ee8ff82c64742cb01693d8bb5795b211b2900fbefce533', '2026-12-29', 'unchanged'),
  ('29 Del. C. 6904', 'd811e14e83831dd6ee809008220d7290c8622e06896f083529d1bfd294dce010', '2026-12-29', 'unchanged'),
  ('29 Del. C. 6908', '50a86c7a817fc9418922e8348036f073e42272b9325f396cf7d311ee647aa894', '2026-12-29', 'unchanged'),
  ('29 Del. C. 6926', '568928e1e71f46a92426b11638e1d8ae4e740f337d38fc5dc191a6e71170ef99', '2026-12-29', 'unchanged'),
  ('29 Del. C. 6960', '3374c481cc2362abaa26b95462ecbef7259af09aeb190d52e0758dfa4ffe2d78', '2026-12-29', 'unchanged'),
  ('29 Del. C. 6980', '186ddba9a4bf2e69a2bf5c6e26fff951671063e014ae81831c4e5640c59af1f3', '2026-12-29', 'unchanged'),
  ('29 Del. C. 6982', '40943092c7bcec819d4d75f5009b9ce3923b1b0f58d0132747c341d0722fbda5', '2026-12-29', 'unchanged'),
  ('29 Del. C. 6986', 'e26e4da5638ccc2dc9f396f73142b21fd6285cb6c38a3e44ea82b606bc70bd9b', '2026-12-29', 'unchanged'),
  ('29 Del. C. 6989B', 'd8a50b867be90c4d495787e7d62fd2ccb2647032353b028cf7aaf20b4337d8ce', '2026-12-29', 'unchanged'),
  ('41 CFR 301-10.132', '2c07c7559be2ef832dcd7e0357d3b0146c8cb68119d89198e016e82ae18afb2d', '2026-12-29', 'unchanged'),
  ('41 CFR 301-10.133', '26598741178f8d97d08fde2df851d23bf3904c648a8ef0d5937300a8d07bf5e7', '2026-12-29', 'unchanged'),
  ('41 CFR 301-10.134', 'bee7335c2b05225d6cc7b24286f394a269a6ce97b8630ad63e69dc22a4f04b9b', '2026-12-29', 'unchanged'),
  ('41 CFR 301-10.135', '89a7798ff57bc8c5a635e965a07deb3dc22b977c9e426a637f08f2e7bb24300c', '2026-12-29', 'unchanged'),
  ('41 CFR 301-10.136', 'd6b9fcf87b48c85376e9d32b0ede8877acd7f594df64744e8ac1a4d03d91af29', '2026-12-29', 'unchanged'),
  ('41 CFR 301-10.141', 'b1f6a87b0c8f477061244e4ed0aa662131a7004ff8959f9a0bc218d901ff7f3c', '2026-12-29', 'unchanged'),
  ('41 CFR 301-10.301', 'fe2de9cdaef6cc4d53d6fff7db3328b901a85f46f891faa071d637bd6156afbe', '2026-12-29', 'unchanged'),
  ('41 CFR 301-10.306', 'cb12a879f5e1e78eeb3c71760d55476f2b44d3bf134104946af437bfefa4018e', '2026-12-29', 'unchanged'),
  ('48 CFR 31.205-46', '662d879af7c24a054b0db3f119f95eaa45f43276d79a1f386630615489c274c6', '2026-12-29', 'unchanged'),
  ('49 U.S.C. 40118', '1744b2750d82787c2fc9cf168718d12b2c9f61ba4fa2a3c0eb31b3be3c079e8f', '2026-12-29', 'unchanged'),
  ('Delaware Executive Order 22', '55a3a2450abbea175988e52ff0a046c41c2894a0487e98ac115620d7bfabd912', '2026-12-29', 'unchanged'),
  ('Delaware Executive Order 49', '37c63d1b461b0aa865067b9a151bed988d6ef305175b98ea2c58648644dda42f', '2026-12-29', 'unchanged'),
  ('GSA mileage rates', '14b3463340ecf0328e70bd4ed25c1105bd08d065b40189f7ff9ccf38eac9a83b', '2026-12-29', 'unchanged');
