-- Invitations between photographers and free months
ALTER TABLE "Photographer" ADD COLUMN "refCode" TEXT NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 10),
  ADD COLUMN "invitedById" UUID, ADD COLUMN "inviteeRewardedAt" TIMESTAMPTZ, ADD COLUMN "inviterRewardedAt" TIMESTAMPTZ,
  ADD COLUMN "bonusMonths" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "bonusUntil" TIMESTAMPTZ;
CREATE UNIQUE INDEX "Photographer_refCode_key" ON "Photographer"("refCode");
CREATE INDEX "Photographer_invitedById_idx" ON "Photographer"("invitedById");
ALTER TABLE "Photographer" ADD CONSTRAINT "Photographer_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "Photographer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- What an enquiry turned into
ALTER TYPE "LeadStatus" ADD VALUE 'WON' BEFORE 'CLOSED';
ALTER TABLE "Lead" ADD COLUMN "amount" INTEGER, ADD COLUMN "currency" TEXT;
-- "Not me": photo ids only, nothing biometric
CREATE TABLE "FaceReject" ("guestId" UUID NOT NULL, "photoId" UUID NOT NULL, CONSTRAINT "FaceReject_pkey" PRIMARY KEY ("guestId", "photoId"));
CREATE INDEX "FaceReject_photoId_idx" ON "FaceReject"("photoId");
ALTER TABLE "FaceReject" ADD CONSTRAINT "FaceReject_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FaceReject" ADD CONSTRAINT "FaceReject_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "Photo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
