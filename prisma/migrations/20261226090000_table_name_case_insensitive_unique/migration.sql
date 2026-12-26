-- Table names must be unique regardless of case: "T1" and "t1" are the same table.
-- Prisma cannot express expression indexes in schema.prisma, so this is added
-- as raw SQL alongside the regular unique constraint on "name".
CREATE UNIQUE INDEX "Table_name_lower_unique" ON "Table" (lower("name"));
