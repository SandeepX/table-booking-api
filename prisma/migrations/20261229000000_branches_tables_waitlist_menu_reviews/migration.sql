-- CreateEnum
CREATE TYPE "WaitlistStatus" AS ENUM ('WAITING', 'NOTIFIED', 'SEATED', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "Branch" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "address" VARCHAR(200),
    "phone" VARCHAR(20),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Branch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Branch_name_key" ON "Branch"("name");

-- Default branch owns all existing data.
INSERT INTO "Branch" ("id", "name", "address", "phone", "isActive", "createdAt", "updatedAt")
VALUES (
  '00000000-0000-4000-8000-000000000001',
  'Main Branch',
  'Kathmandu',
  NULL,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
);

-- Scope tables to a branch; names stay unique per branch.
ALTER TABLE "Table" ADD COLUMN "branchId" UUID;
UPDATE "Table" SET "branchId" = '00000000-0000-4000-8000-000000000001' WHERE "branchId" IS NULL;
ALTER TABLE "Table" ALTER COLUMN "branchId" SET NOT NULL;

DROP INDEX "Table_name_key";
DROP INDEX "Table_name_lower_unique";
CREATE UNIQUE INDEX "Table_branchId_name_key" ON "Table"("branchId", "name");
CREATE UNIQUE INDEX "Table_branchId_name_lower_unique" ON "Table"("branchId", lower("name"));
CREATE INDEX "Table_branchId_isActive_idx" ON "Table"("branchId", "isActive");
ALTER TABLE "Table" ADD CONSTRAINT "Table_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Scope weekly hours to a branch.
ALTER TABLE "OpeningHour" ADD COLUMN "branchId" UUID;
UPDATE "OpeningHour" SET "branchId" = '00000000-0000-4000-8000-000000000001' WHERE "branchId" IS NULL;
ALTER TABLE "OpeningHour" ALTER COLUMN "branchId" SET NOT NULL;
ALTER TABLE "OpeningHour" DROP CONSTRAINT "OpeningHour_pkey";
ALTER TABLE "OpeningHour" ADD CONSTRAINT "OpeningHour_pkey" PRIMARY KEY ("branchId", "dayOfWeek");
ALTER TABLE "OpeningHour" ADD CONSTRAINT "OpeningHour_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Scope holidays to a branch.
ALTER TABLE "Holiday" ADD COLUMN "branchId" UUID;
UPDATE "Holiday" SET "branchId" = '00000000-0000-4000-8000-000000000001' WHERE "branchId" IS NULL;
ALTER TABLE "Holiday" ALTER COLUMN "branchId" SET NOT NULL;
ALTER TABLE "Holiday" DROP CONSTRAINT "Holiday_pkey";
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_pkey" PRIMARY KEY ("branchId", "date");
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: joined tables for a booking
CREATE TABLE "BookingTable" (
    "bookingId" UUID NOT NULL,
    "tableId" UUID NOT NULL,

    CONSTRAINT "BookingTable_pkey" PRIMARY KEY ("bookingId", "tableId")
);
CREATE INDEX "BookingTable_tableId_idx" ON "BookingTable"("tableId");
ALTER TABLE "BookingTable" ADD CONSTRAINT "BookingTable_bookingId_fkey"
  FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BookingTable" ADD CONSTRAINT "BookingTable_tableId_fkey"
  FOREIGN KEY ("tableId") REFERENCES "Table"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable: menu
CREATE TABLE "MenuItem" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "category" VARCHAR(60) NOT NULL DEFAULT 'Main',
    "pricePaisa" INTEGER NOT NULL,
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MenuItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MenuItem_branchId_isActive_idx" ON "MenuItem"("branchId", "isActive");
ALTER TABLE "MenuItem" ADD CONSTRAINT "MenuItem_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MenuItem" ADD CONSTRAINT "menu_item_price_check" CHECK ("pricePaisa" >= 0);

-- CreateTable: pre-ordered dishes
CREATE TABLE "BookingItem" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "menuItemId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPricePaisa" INTEGER NOT NULL,
    "notes" VARCHAR(200),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BookingItem_bookingId_menuItemId_key" ON "BookingItem"("bookingId", "menuItemId");
CREATE INDEX "BookingItem_menuItemId_idx" ON "BookingItem"("menuItemId");
ALTER TABLE "BookingItem" ADD CONSTRAINT "BookingItem_bookingId_fkey"
  FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BookingItem" ADD CONSTRAINT "BookingItem_menuItemId_fkey"
  FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingItem" ADD CONSTRAINT "booking_item_quantity_check" CHECK ("quantity" > 0);

-- CreateTable: waitlist
CREATE TABLE "WaitlistEntry" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "customerId" UUID,
    "guestName" VARCHAR(100),
    "guestPhone" VARCHAR(20),
    "guestEmail" VARCHAR(254),
    "partySize" INTEGER NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "WaitlistStatus" NOT NULL DEFAULT 'WAITING',
    "notifiedAt" TIMESTAMPTZ(3),
    "expiresAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "WaitlistEntry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WaitlistEntry_branchId_status_startsAt_idx" ON "WaitlistEntry"("branchId", "status", "startsAt");
CREATE INDEX "WaitlistEntry_customerId_idx" ON "WaitlistEntry"("customerId");
ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "waitlist_party_time_check"
  CHECK ("partySize" > 0 AND "endsAt" > "startsAt");

-- CreateTable: reviews
CREATE TABLE "Review" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Review_bookingId_key" ON "Review"("bookingId");
CREATE INDEX "Review_customerId_idx" ON "Review"("customerId");
ALTER TABLE "Review" ADD CONSTRAINT "Review_bookingId_fkey"
  FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Review" ADD CONSTRAINT "Review_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Review" ADD CONSTRAINT "review_rating_check" CHECK ("rating" BETWEEN 1 AND 5);
