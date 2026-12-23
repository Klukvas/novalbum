-- Keys that let the Lightroom plug-in act for a photographer.
CREATE TABLE "AppKey" (
  "id" UUID NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "photographerId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "usedAt" TIMESTAMPTZ,
  CONSTRAINT "AppKey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AppKey_tokenHash_key" ON "AppKey"("tokenHash");
CREATE INDEX "AppKey_photographerId_idx" ON "AppKey"("photographerId");
ALTER TABLE "AppKey" ADD CONSTRAINT "AppKey_photographerId_fkey" FOREIGN KEY ("photographerId") REFERENCES "Photographer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
