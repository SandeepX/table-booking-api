-- Audit logs, promo codes, special events, QR check-in, no-show protection,
-- SMS/language preferences.

ALTER TABLE "User"
ADD COLUMN "preferredLanguage" VARCHAR(5) NOT NULL DEFAULT 'en',
ADD COLUMN "noShowCount" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "WaitlistEntry"
ADD COLUMN "language" VARCHAR(5) NOT NULL DEFAULT 'en';

ALTER TABLE "Payment"
ADD COLUMN "forfeitedAt" TIMESTAMPTZ(3);

ALTER TABLE "Booking"
ADD COLUMN "checkInCode" VARCHAR(40),
ADD COLUMN "language" VARCHAR(5) NOT NULL DEFAULT 'en',
ADD COLUMN "promoCodeId" UUID,
ADD COLUMN "discountAmountPaisa" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "specialEventId" UUID,
ADD COLUMN "depositForfeitedAt" TIMESTAMPTZ(3),
ADD COLUMN "noShowAt" TIMESTAMPTZ(3);

CREATE TABLE "PromoCode" (
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "description" VARCHAR(300),
    "discountPercent" INTEGER NOT NULL,
    "maxUses" INTEGER,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "validUntil" TIMESTAMPTZ(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "PromoCode_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SpecialEvent" (
    "id" UUID NOT NULL,
    "branchId" UUID,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "startDate" VARCHAR(10) NOT NULL,
    "endDate" VARCHAR(10) NOT NULL,
    "depositPerSeatPaisa" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "SpecialEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SpecialEventMenuItem" (
    "eventId" UUID NOT NULL,
    "menuItemId" UUID NOT NULL,
    CONSTRAINT "SpecialEventMenuItem_pkey" PRIMARY KEY ("eventId", "menuItemId")
);

CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "action" VARCHAR(60) NOT NULL,
    "entityType" VARCHAR(40) NOT NULL,
    "entityId" UUID NOT NULL,
    "bookingId" UUID,
    "branchId" UUID,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Booking_checkInCode_key" ON "Booking"("checkInCode");
CREATE INDEX "Booking_promoCodeId_idx" ON "Booking"("promoCodeId");
CREATE INDEX "Booking_specialEventId_idx" ON "Booking"("specialEventId");
CREATE UNIQUE INDEX "PromoCode_code_key" ON "PromoCode"("code");
CREATE INDEX "PromoCode_isActive_idx" ON "PromoCode"("isActive");
CREATE INDEX "SpecialEvent_branchId_isActive_idx" ON "SpecialEvent"("branchId", "isActive");
CREATE INDEX "SpecialEvent_startDate_endDate_idx" ON "SpecialEvent"("startDate", "endDate");
CREATE INDEX "SpecialEventMenuItem_menuItemId_idx" ON "SpecialEventMenuItem"("menuItemId");
CREATE INDEX "AuditLog_branchId_createdAt_idx" ON "AuditLog"("branchId", "createdAt");
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");
CREATE INDEX "AuditLog_bookingId_idx" ON "AuditLog"("bookingId");

ALTER TABLE "Booking" ADD CONSTRAINT "Booking_promoCodeId_fkey" FOREIGN KEY ("promoCodeId") REFERENCES "PromoCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_specialEventId_fkey" FOREIGN KEY ("specialEventId") REFERENCES "SpecialEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SpecialEvent" ADD CONSTRAINT "SpecialEvent_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SpecialEventMenuItem" ADD CONSTRAINT "SpecialEventMenuItem_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "SpecialEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SpecialEventMenuItem" ADD CONSTRAINT "SpecialEventMenuItem_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
