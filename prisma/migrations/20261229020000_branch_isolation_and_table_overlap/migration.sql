-- Branch isolation: staff accounts belong to one branch.
ALTER TABLE "User" ADD COLUMN "branchId" UUID;
CREATE INDEX "User_branchId_idx" ON "User"("branchId");
ALTER TABLE "User" ADD CONSTRAINT "User_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing staff accounts belong to the default branch.
UPDATE "User"
SET "branchId" = '00000000-0000-4000-8000-000000000001'
WHERE "role" = 'STAFF' AND "branchId" IS NULL;

-- Joined tables: database-level overlap guard for every table in a group.
-- The booking_no_overlap exclusion constraint only covers Booking.tableId,
-- so this trigger checks both primary and joined tables for overlaps against
-- other active bookings' primary and joined tables. Table rows are locked
-- (FOR UPDATE) in the same way the application locks them, so concurrent
-- transactions serialize per table and cannot both pass the check.
CREATE OR REPLACE FUNCTION check_booking_table_overlap() RETURNS trigger AS $$
DECLARE
  v_booking_id UUID;
  v_table_id UUID;
  v_starts_at TIMESTAMPTZ;
  v_ends_at TIMESTAMPTZ;
  v_active BOOLEAN;
BEGIN
  IF TG_TABLE_NAME = 'Booking' THEN
    IF NEW."status" NOT IN ('PENDING_PAYMENT', 'CONFIRMED') THEN
      RETURN NEW;
    END IF;
    v_booking_id := NEW."id";
    v_starts_at := NEW."startsAt";
    v_ends_at := NEW."endsAt";

    FOR v_table_id IN
      SELECT NEW."tableId"
      UNION
      SELECT "tableId" FROM "BookingTable" WHERE "bookingId" = NEW."id"
    LOOP
      PERFORM 1 FROM "Table" WHERE id = v_table_id FOR UPDATE;
      IF EXISTS (
        SELECT 1
        FROM "Booking" b
        WHERE b."id" <> v_booking_id
          AND b."status" IN ('PENDING_PAYMENT', 'CONFIRMED')
          AND b."startsAt" < v_ends_at
          AND b."endsAt" > v_starts_at
          AND (
            b."tableId" = v_table_id
            OR EXISTS (
              SELECT 1 FROM "BookingTable" x
              WHERE x."bookingId" = b."id" AND x."tableId" = v_table_id
            )
          )
      ) THEN
        RAISE EXCEPTION 'Table % is already booked for that time slot', v_table_id
          USING ERRCODE = '23P01', CONSTRAINT = 'booking_table_no_overlap';
      END IF;
    END LOOP;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'BookingTable' THEN
    SELECT b."id", b."startsAt", b."endsAt",
           b."status" IN ('PENDING_PAYMENT', 'CONFIRMED')
      INTO v_booking_id, v_starts_at, v_ends_at, v_active
      FROM "Booking" b
      WHERE b."id" = NEW."bookingId";
    IF NOT FOUND OR NOT v_active THEN
      RETURN NEW;
    END IF;
    v_table_id := NEW."tableId";

    PERFORM 1 FROM "Table" WHERE id = v_table_id FOR UPDATE;
    IF EXISTS (
      SELECT 1
      FROM "Booking" b
      WHERE b."id" <> v_booking_id
        AND b."status" IN ('PENDING_PAYMENT', 'CONFIRMED')
        AND b."startsAt" < v_ends_at
        AND b."endsAt" > v_starts_at
        AND (
          b."tableId" = v_table_id
          OR EXISTS (
            SELECT 1 FROM "BookingTable" x
            WHERE x."bookingId" = b."id" AND x."tableId" = v_table_id
          )
        )
    ) THEN
      RAISE EXCEPTION 'Table % is already booked for that time slot', v_table_id
        USING ERRCODE = '23P01', CONSTRAINT = 'booking_table_no_overlap';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER booking_no_overlap_trigger
BEFORE INSERT OR UPDATE OF "tableId", "startsAt", "endsAt", "status"
ON "Booking"
FOR EACH ROW EXECUTE FUNCTION check_booking_table_overlap();

CREATE TRIGGER booking_table_no_overlap_trigger
BEFORE INSERT OR UPDATE OF "bookingId", "tableId"
ON "BookingTable"
FOR EACH ROW EXECUTE FUNCTION check_booking_table_overlap();
