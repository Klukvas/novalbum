ALTER TABLE "Photographer" ADD COLUMN "termsAcceptedAt" TIMESTAMPTZ,
    ADD COLUMN "deletionStartedAt" TIMESTAMPTZ,
    ADD COLUMN "termsVersion" TEXT;

CREATE TABLE "DeletionCancellation" (
    "externalId" TEXT PRIMARY KEY,
    "photographerId" UUID NOT NULL REFERENCES "Photographer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "retryAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "DeletionCancellation_retryAt_idx" ON "DeletionCancellation"("retryAt");
