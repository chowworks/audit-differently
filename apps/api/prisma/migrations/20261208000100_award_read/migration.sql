-- Issue #156: what the first reading of an emailed award found, kept on the email's row in the transaction that makes its
-- engagement: each attachment's kind, by the provider's attachment id, and the budget lines read from them. A retry files
-- what is left from it and never reads the documents again, so a file left out after its tries (or an AI reading that
-- answers differently) never changes what is filed or loses the budget. Null until an engagement is made. A column and
-- its check only.
ALTER TABLE "InboundReceipt" ADD COLUMN "awardRead" JSONB;
ALTER TABLE "InboundReceipt" ADD CONSTRAINT "InboundReceipt_awardRead_check"
  CHECK ("awardRead" IS NULL OR jsonb_typeof("awardRead") = 'object');
