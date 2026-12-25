-- Trust phase 4 (T-038): booking messages.
-- Additive only; safe to re-run. Run by the Founder in the Neon editor
-- BEFORE this version of the site is deployed.

CREATE TABLE IF NOT EXISTS "BookingMessage" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'text',
    "side" TEXT NOT NULL,
    "authorId" TEXT,
    "body" TEXT NOT NULL DEFAULT '',
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "clientKey" TEXT,
    "reportedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingMessage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "BookingThreadRead" (
    "bookingId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lastReadAt" TIMESTAMP(3),
    "notifiedAt" TIMESTAMP(3),

    CONSTRAINT "BookingThreadRead_pkey" PRIMARY KEY ("bookingId", "userId")
);

CREATE INDEX IF NOT EXISTS "BookingMessage_bookingId_createdAt_idx" ON "BookingMessage"("bookingId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "BookingMessage_bookingId_authorId_clientKey_key" ON "BookingMessage"("bookingId", "authorId", "clientKey");

DO $$ BEGIN
  ALTER TABLE "BookingMessage" ADD CONSTRAINT "BookingMessage_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "BookingThreadRead" ADD CONSTRAINT "BookingThreadRead_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
