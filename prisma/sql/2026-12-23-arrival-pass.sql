-- Trust phase 3 (T-035): the Arrival Pass.
-- Additive only; safe to re-run. Run by the Founder in the Neon editor,
-- after 2026-12-21-professionals.sql and 2026-12-22-assignments.sql.
-- The six digit code is never stored: it is worked out from a server secret.

CREATE TABLE IF NOT EXISTS "ArrivalPass" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "usedAt" TIMESTAMP(3),
    "usedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ArrivalPass_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ArrivalPass_bookingId_status_idx" ON "ArrivalPass"("bookingId", "status");
CREATE INDEX IF NOT EXISTS "ArrivalPass_assignmentId_status_idx" ON "ArrivalPass"("assignmentId", "status");

DO $$ BEGIN
  ALTER TABLE "ArrivalPass" ADD CONSTRAINT "ArrivalPass_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ArrivalPass" ADD CONSTRAINT "ArrivalPass_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "BookingAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
