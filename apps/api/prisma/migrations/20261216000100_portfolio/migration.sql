-- Issue #89 (owner's decisions, 2026-12-16).
--
-- Each award may name its Accountant, the owner or bookkeeper who keeps its books: an owner sets it on the award's page
-- and may leave it unassigned. A person whose account goes leaves the award unassigned.
ALTER TABLE "Engagement" ADD COLUMN "accountantId" TEXT;
ALTER TABLE "Engagement" ADD CONSTRAINT "Engagement_accountantId_fkey"
  FOREIGN KEY ("accountantId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Engagement_accountantId_idx" ON "Engagement"("accountantId");

-- A person's own saved views of the award list (per person, never shared): a name and the list's settings (tab,
-- search, column filters, sort). It holds no award data, so it carries no workspaceId; like TermsAcceptance, a person
-- reads and changes only their own rows.
CREATE TABLE "SavedAwardView" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "settings" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SavedAwardView_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SavedAwardView_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 60)
);
CREATE UNIQUE INDEX "SavedAwardView_userId_name_key" ON "SavedAwardView"("userId", "name");
ALTER TABLE "SavedAwardView" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_read" ON "SavedAwardView" FOR SELECT USING ("userId" = (SELECT "app_user_id"()));
CREATE POLICY "tenant_insert" ON "SavedAwardView" FOR INSERT WITH CHECK ("userId" = (SELECT "app_user_id"()));
CREATE POLICY "tenant_delete" ON "SavedAwardView" FOR DELETE USING ("userId" = (SELECT "app_user_id"()));
