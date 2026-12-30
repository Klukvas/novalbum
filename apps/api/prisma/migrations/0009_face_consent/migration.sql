ALTER TABLE "Album" ADD COLUMN "faceCleanup" BOOLEAN NOT NULL DEFAULT false;
CREATE TYPE "FaceConsentKind" AS ENUM ('SEARCH', 'HIDE');
CREATE TABLE "FaceConsent" (
    "id" UUID PRIMARY KEY,
    "albumId" UUID NOT NULL REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "guestId" UUID NOT NULL,
    "kind" "FaceConsentKind" NOT NULL,
    "version" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "FaceConsent_albumId_guestId_idx" ON "FaceConsent"("albumId", "guestId");
ALTER TABLE "Export" ADD COLUMN "studio" BOOLEAN;
ALTER TABLE "Guest" ADD COLUMN "faceRevision" INTEGER NOT NULL DEFAULT 0;
