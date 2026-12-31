-- Additive only: a nullable column, no backfill. NULL draws the plain code exactly as before, and the previous release never reads it.
ALTER TABLE "Album" ADD COLUMN "qrStyle" JSONB;
