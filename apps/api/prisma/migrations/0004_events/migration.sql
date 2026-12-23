-- One-time payment for one album: its own space and term, outside the plan
ALTER TABLE "Album" ADD COLUMN "passUntil" TIMESTAMPTZ, ADD COLUMN "passBytes" BIGINT, ADD COLUMN "passNoticeAt" TIMESTAMPTZ,
  ADD COLUMN "wishes" BOOLEAN NOT NULL DEFAULT true;
CREATE TABLE "Pass" (
  "id" UUID NOT NULL, "photographerId" UUID NOT NULL, "albumId" UUID, "provider" TEXT NOT NULL, "checkoutId" TEXT NOT NULL, "orderId" TEXT,
  "amount" INTEGER, "currency" TEXT, "paidAt" TIMESTAMPTZ, "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Pass_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Pass_checkoutId_key" ON "Pass"("checkoutId");
CREATE UNIQUE INDEX "Pass_orderId_key" ON "Pass"("orderId");
CREATE INDEX "Pass_photographerId_idx" ON "Pass"("photographerId");
CREATE INDEX "Pass_albumId_idx" ON "Pass"("albumId");
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_photographerId_fkey" FOREIGN KEY ("photographerId") REFERENCES "Photographer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- Moving a shoot in from a link
CREATE TYPE "ImportStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED', 'CANCELED');
CREATE TABLE "Import" (
  "id" UUID NOT NULL, "albumId" UUID NOT NULL, "kind" TEXT NOT NULL, "url" TEXT NOT NULL, "status" "ImportStatus" NOT NULL DEFAULT 'QUEUED',
  "size" BIGINT, "loaded" BIGINT NOT NULL DEFAULT 0, "total" INTEGER NOT NULL DEFAULT 0, "added" INTEGER NOT NULL DEFAULT 0, "duplicates" INTEGER NOT NULL DEFAULT 0, "failed" INTEGER NOT NULL DEFAULT 0,
  "problems" JSONB NOT NULL DEFAULT '[]', "error" TEXT, "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, "finishedAt" TIMESTAMPTZ,
  CONSTRAINT "Import_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Import_albumId_createdAt_idx" ON "Import"("albumId", "createdAt");
ALTER TABLE "Import" ADD CONSTRAINT "Import_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- One running import per album, whatever the number of tabs
CREATE UNIQUE INDEX "Import_active_key" ON "Import"("albumId") WHERE "status" IN ('QUEUED', 'RUNNING');
-- Voice wishes for the couple
CREATE TABLE "Wish" (
  "id" UUID NOT NULL, "albumId" UUID NOT NULL, "guestId" UUID, "status" "MediaStatus" NOT NULL DEFAULT 'PROCESSING',
  "bytes" BIGINT NOT NULL, "durationMs" INTEGER, "peaks" INTEGER[], "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Wish_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Wish_albumId_createdAt_idx" ON "Wish"("albumId", "createdAt");
CREATE INDEX "Wish_guestId_idx" ON "Wish"("guestId");
ALTER TABLE "Wish" ADD CONSTRAINT "Wish_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Wish" ADD CONSTRAINT "Wish_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
