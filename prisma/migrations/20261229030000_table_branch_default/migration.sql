-- Tables default to the main branch when a caller omits branchId.
ALTER TABLE "Table"
  ALTER COLUMN "branchId" SET DEFAULT '00000000-0000-4000-8000-000000000001';
