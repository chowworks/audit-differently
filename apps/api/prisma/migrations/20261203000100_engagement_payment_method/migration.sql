-- Issue #113 (A-01): how the grantee is paid (e.g. "Cost reimbursement, monthly"), read from the award
-- document and confirmed by a person. Free text, optional; distinct from submissionMethod (how the report
-- is submitted). No tenant trigger needed: it is a scalar column on Engagement, which already carries its
-- workspaceId.
ALTER TABLE "Engagement" ADD COLUMN "paymentMethod" TEXT;
