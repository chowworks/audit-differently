-- Issue #112 (owner's decision, 2026-12-04): how an award is paid is a ready-made custom workspace field
-- ("Payment method", a blueprint an owner adds), not a column. This drops the column 20261203000100 added for
-- #113, which dev has already applied, so that migration stays and this one undoes it. The reader no longer
-- reads it. Nothing else refers to the column (no trigger, policy or view).
ALTER TABLE "Engagement" DROP COLUMN "paymentMethod";
