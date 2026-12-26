-- Rule sets for every engagement (#116; owner's decision, 2026-12-24): the workspace keeps the rule sets its engagements
-- follow, and an engagement may keep its own list instead, which replaces the workspace's for that engagement only.
-- Award terms stay on the engagement. Add-only.
--
-- Workspace_4_admin_lists admits only the columns it names, so the platform admin never changes "ruleSets".
ALTER TABLE "Workspace" ADD COLUMN "ruleSets" TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE "Engagement" ADD COLUMN "ownRuleSets" BOOLEAN NOT NULL DEFAULT false;

-- Nothing changes under anyone: an engagement that already has rule sets keeps them as its own list. One with none
-- follows the workspace's, which starts empty.
UPDATE "Engagement" SET "ownRuleSets" = true WHERE cardinality("ruleSets") > 0;
