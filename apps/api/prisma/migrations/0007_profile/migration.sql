-- Public page of a studio. Only adds: the previous version never reads these and its deletes leave rows that the new one cleans up.
CREATE TABLE "Profile" (
  "photographerId" UUID NOT NULL,
  "slug" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "city" TEXT,
  "consentAt" TIMESTAMPTZ,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Profile_pkey" PRIMARY KEY ("photographerId")
);
CREATE UNIQUE INDEX "Profile_slug_key" ON "Profile"("slug");
ALTER TABLE "Profile" ADD CONSTRAINT "Profile_photographerId_fkey" FOREIGN KEY ("photographerId") REFERENCES "Photographer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ProfilePhoto" (
  "id" UUID NOT NULL,
  "profileId" UUID,
  "photoId" UUID,
  "key" TEXT NOT NULL,
  "secret" TEXT,
  "position" INTEGER NOT NULL,
  "ready" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProfilePhoto_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProfilePhoto_key_key" ON "ProfilePhoto"("key");
CREATE INDEX "ProfilePhoto_profileId_position_idx" ON "ProfilePhoto"("profileId", "position");
CREATE INDEX "ProfilePhoto_photoId_idx" ON "ProfilePhoto"("photoId");
-- SET NULL, not CASCADE: the row is what remembers the public files that still have to go.
ALTER TABLE "ProfilePhoto" ADD CONSTRAINT "ProfilePhoto_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("photographerId") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProfilePhoto" ADD CONSTRAINT "ProfilePhoto_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "Photo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Lead" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'ALBUM';
