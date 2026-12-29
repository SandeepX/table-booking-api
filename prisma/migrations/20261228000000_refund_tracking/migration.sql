-- Track deposit refund decisions for cancelled bookings and give staff a
-- pending/refunded queue. Refunds themselves are processed manually at the
-- gateway; this records eligibility, amount, and staff completion.
CREATE TYPE "RefundStatus" AS ENUM ('NONE', 'PENDING', 'NOT_ELIGIBLE', 'REFUNDED');

ALTER TABLE "Payment"
  ADD COLUMN "refundStatus" "RefundStatus" NOT NULL DEFAULT 'NONE',
  ADD COLUMN "refundAmountPaisa" INTEGER,
  ADD COLUMN "refundReference" VARCHAR(200),
  ADD COLUMN "refundNote" VARCHAR(300),
  ADD COLUMN "refundedAt" TIMESTAMPTZ(3),
  ADD COLUMN "refundedById" UUID;

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_refundedById_fkey"
  FOREIGN KEY ("refundedById") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Payment_refundStatus_idx" ON "Payment"("refundStatus");
