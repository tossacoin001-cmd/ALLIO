-- Trust phase 1 (T-032): named professionals and their documents.
-- Additive only; safe to re-run. Run by the Founder in the Neon editor.

CREATE TABLE IF NOT EXISTS "Professional" (
    "id" TEXT NOT NULL,
    "partnerUserId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "services" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'invited',
    "statusReason" TEXT,
    "submittedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Professional_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Professional_partnerUserId_idx" ON "Professional"("partnerUserId");
CREATE INDEX IF NOT EXISTS "Professional_status_idx" ON "Professional"("status");

CREATE TABLE IF NOT EXISTS "ProfessionalDocument" (
    "id" TEXT NOT NULL,
    "professionalId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "storage" TEXT NOT NULL,
    "blobPathname" TEXT,
    "data" BYTEA,
    "issuedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProfessionalDocument_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ProfessionalDocument_professionalId_idx" ON "ProfessionalDocument"("professionalId");

DO $$ BEGIN
  ALTER TABLE "ProfessionalDocument" ADD CONSTRAINT "ProfessionalDocument_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "Professional"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
