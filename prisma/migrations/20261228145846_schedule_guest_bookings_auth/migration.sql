-- CreateEnum
CREATE TYPE "BookingSource" AS ENUM ('ONLINE', 'WALK_IN', 'PHONE');

-- CreateEnum
CREATE TYPE "AuthTokenType" AS ENUM ('PASSWORD_RESET', 'EMAIL_VERIFICATION');

-- DropForeignKey
ALTER TABLE "Booking" DROP CONSTRAINT "Booking_customerId_fkey";

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "checkedInAt" TIMESTAMPTZ(3),
ADD COLUMN     "guestEmail" VARCHAR(254),
ADD COLUMN     "guestName" VARCHAR(100),
ADD COLUMN     "guestPhone" VARCHAR(20),
ADD COLUMN     "seatedAt" TIMESTAMPTZ(3),
ADD COLUMN     "source" "BookingSource" NOT NULL DEFAULT 'ONLINE',
ALTER COLUMN "customerId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailVerifiedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "AuthToken" (
    "id" UUID NOT NULL,
    "type" "AuthTokenType" NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpeningHour" (
    "dayOfWeek" INTEGER NOT NULL,
    "openMinute" INTEGER NOT NULL,
    "closeMinute" INTEGER NOT NULL,
    "isClosed" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OpeningHour_pkey" PRIMARY KEY ("dayOfWeek")
);

-- CreateTable
CREATE TABLE "Holiday" (
    "date" VARCHAR(10) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "isClosed" BOOLEAN NOT NULL DEFAULT true,
    "openMinute" INTEGER,
    "closeMinute" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("date")
);

-- CreateIndex
CREATE UNIQUE INDEX "AuthToken_tokenHash_key" ON "AuthToken"("tokenHash");

-- CreateIndex
CREATE INDEX "AuthToken_userId_type_idx" ON "AuthToken"("userId", "type");

-- CreateIndex
CREATE INDEX "AuthToken_expiresAt_idx" ON "AuthToken"("expiresAt");

-- AddForeignKey
ALTER TABLE "AuthToken" ADD CONSTRAINT "AuthToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ─────────────────────────────────────────────────────────────────────────────
-- Hand-written constraints and default schedule
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE "OpeningHour"
  ADD CONSTRAINT "opening_hour_range_check" CHECK (
    "openMinute" BETWEEN 0 AND 1439
    AND "closeMinute" BETWEEN 1 AND 1440
    AND "closeMinute" > "openMinute"
  );

ALTER TABLE "Holiday"
  ADD CONSTRAINT "holiday_hours_check" CHECK (
    ("isClosed" = true AND "openMinute" IS NULL AND "closeMinute" IS NULL)
    OR (
      "isClosed" = false
      AND "openMinute" BETWEEN 0 AND 1439
      AND "closeMinute" BETWEEN 1 AND 1440
      AND "closeMinute" > "openMinute"
    )
  );

-- Every booking has an identifiable guest; online bookings always belong to a user.
ALTER TABLE "Booking"
  ADD CONSTRAINT "booking_guest_check" CHECK (
    ("customerId" IS NOT NULL OR "guestName" IS NOT NULL)
    AND ("source" <> 'ONLINE' OR "customerId" IS NOT NULL)
  );

-- Default schedule: 11:00-22:00 Nepal time, every day.
INSERT INTO "OpeningHour" ("dayOfWeek", "openMinute", "closeMinute", "isClosed", "updatedAt")
SELECT d, 660, 1320, false, CURRENT_TIMESTAMP
FROM generate_series(0, 6) AS d
ON CONFLICT ("dayOfWeek") DO NOTHING;

-- Existing accounts predate email verification.
UPDATE "User" SET "emailVerifiedAt" = CURRENT_TIMESTAMP WHERE "emailVerifiedAt" IS NULL;
