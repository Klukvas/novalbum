-- Additive only: a nullable column, no backfill. NULL keeps older accounts as they are, and the previous release never reads it.
CREATE TYPE "AccountKind" AS ENUM ('EVENT', 'PHOTOGRAPHER');

ALTER TABLE "Photographer" ADD COLUMN "kind" "AccountKind";
