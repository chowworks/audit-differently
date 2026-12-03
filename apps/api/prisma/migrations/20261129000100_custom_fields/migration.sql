-- Custom fields on engagements (GitHub issue #95): fields a workspace's owners add, each with a name, a type (text,
-- number, date, checkbox or list of values), the kinds of engagement it applies to and whether it is required
-- (CustomField in packages/types), and each engagement's values by field key. Add-only. Workspace_4_admin_lists admits
-- only the name and the lists it names, so the platform admin never changes the fields; the values live on the
-- engagement, below the workspace, where no admin policy reaches.
ALTER TABLE "Workspace" ADD COLUMN "customFields" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "Engagement" ADD COLUMN "customValues" JSONB NOT NULL DEFAULT '{}';
