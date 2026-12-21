-- Trust phase 2 (T-033): named assignment and who is on site.
-- Additive only; safe to re-run. Run by the Founder in the Neon editor,
-- after 2026-12-21-professionals.sql.

ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "recipientName" TEXT;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "recipientPhone" TEXT;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "onsiteName" TEXT;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "onsitePhone" TEXT;

CREATE TABLE IF NOT EXISTS "BookingAssignment" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "professionalId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'proposed',
    "proposedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BookingAssignment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "BookingAssignment_bookingId_status_idx" ON "BookingAssignment"("bookingId", "status");
CREATE INDEX IF NOT EXISTS "BookingAssignment_professionalId_status_idx" ON "BookingAssignment"("professionalId", "status");

DO $$ BEGIN
  ALTER TABLE "BookingAssignment" ADD CONSTRAINT "BookingAssignment_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "BookingAssignment" ADD CONSTRAINT "BookingAssignment_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "Professional"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
