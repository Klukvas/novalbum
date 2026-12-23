-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "vector";

-- CreateEnum
CREATE TYPE "SubStatus" AS ENUM ('TRIAL', 'ACTIVE', 'PAST_DUE', 'READ_ONLY', 'CANCELED');

-- CreateEnum
CREATE TYPE "AlbumStage" AS ENUM ('BEFORE', 'PEEK', 'FULL');

-- CreateEnum
CREATE TYPE "FaceSearchMode" AS ENUM ('off', 'A', 'B');

-- CreateEnum
CREATE TYPE "DownloadMode" AS ENUM ('OFF', 'WEB', 'ORIGINAL');

-- CreateEnum
CREATE TYPE "DownloadScope" AS ENUM ('ALL', 'GUESTS');

-- CreateEnum
CREATE TYPE "Source" AS ENUM ('PHOTOGRAPHER', 'GUEST');

-- CreateEnum
CREATE TYPE "MediaKind" AS ENUM ('PHOTO', 'VIDEO');

-- CreateEnum
CREATE TYPE "MediaStatus" AS ENUM ('UPLOADING', 'PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "Visibility" AS ENUM ('VISIBLE', 'PENDING', 'HIDDEN', 'QUARANTINED');

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('GUEST', 'COUPLE', 'PHOTOGRAPHER');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'CLOSED');

-- CreateEnum
CREATE TYPE "ExportStatus" AS ENUM ('QUEUED', 'RUNNING', 'READY', 'FAILED', 'EXPIRED');

-- CreateTable
CREATE TABLE "Photographer" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'uk',
    "country" TEXT NOT NULL DEFAULT 'UA',
    "notify" JSONB NOT NULL,
    "emailVerifiedAt" TIMESTAMPTZ,
    "usedBytes" BIGINT NOT NULL DEFAULT 0,
    "quotaWarned" INTEGER NOT NULL DEFAULT 0,
    "deleteAfter" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Photographer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "photographerId" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthToken" (
    "id" TEXT NOT NULL,
    "photographerId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "usedAt" TIMESTAMPTZ,

    CONSTRAINT "AuthToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Brand" (
    "photographerId" UUID NOT NULL,
    "studioName" TEXT NOT NULL,
    "logoKey" TEXT,
    "accent" TEXT,
    "fontPair" TEXT NOT NULL DEFAULT 'journal',
    "theme" TEXT NOT NULL DEFAULT 'light',
    "linkUrl" TEXT,
    "about" TEXT,
    "leadMode" TEXT NOT NULL DEFAULT 'FORM',
    "leadUrl" TEXT,
    "customDomain" TEXT,

    CONSTRAINT "Brand_pkey" PRIMARY KEY ("photographerId")
);

-- CreateTable
CREATE TABLE "Plan" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "priceMonth" INTEGER NOT NULL,
    "priceYear" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "bytes" BIGINT NOT NULL,
    "albums" INTEGER,
    "customDomain" BOOLEAN NOT NULL,
    "fullBranding" BOOLEAN NOT NULL,
    "sort" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "photographerId" UUID NOT NULL,
    "planId" TEXT NOT NULL,
    "status" "SubStatus" NOT NULL DEFAULT 'TRIAL',
    "interval" TEXT NOT NULL DEFAULT 'month',
    "provider" TEXT,
    "externalId" TEXT,
    "customerId" TEXT,
    "periodEnd" TIMESTAMPTZ,
    "graceUntil" TIMESTAMPTZ,
    "cancelAt" TIMESTAMPTZ,
    "providerUpdatedAt" TIMESTAMPTZ,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("photographerId")
);

-- CreateTable
CREATE TABLE "BillingEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "receivedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Album" (
    "id" UUID NOT NULL,
    "photographerId" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "liveToken" TEXT NOT NULL,
    "inviteToken" TEXT NOT NULL,
    "mediaKey" TEXT NOT NULL,
    "nameA" TEXT NOT NULL,
    "nameB" TEXT,
    "eventDate" DATE NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'uk',
    "stage" "AlbumStage" NOT NULL DEFAULT 'BEFORE',
    "coverId" UUID,
    "guestUploads" BOOLEAN NOT NULL DEFAULT true,
    "premoderate" BOOLEAN NOT NULL DEFAULT false,
    "comments" BOOLEAN NOT NULL DEFAULT true,
    "download" "DownloadMode" NOT NULL DEFAULT 'WEB',
    "downloadScope" "DownloadScope" NOT NULL DEFAULT 'ALL',
    "watermark" BOOLEAN NOT NULL DEFAULT false,
    "keepGps" BOOLEAN NOT NULL DEFAULT false,
    "selectionLimit" INTEGER NOT NULL DEFAULT 50,
    "selectionSentAt" TIMESTAMPTZ,
    "guestAlbumBytes" BIGINT NOT NULL DEFAULT 20000000000,
    "videoSeconds" INTEGER NOT NULL DEFAULT 60,
    "pinHash" TEXT,
    "faceSearchMode" "FaceSearchMode" NOT NULL DEFAULT 'off',
    "faceConsentAt" TIMESTAMPTZ,
    "usedBytes" BIGINT NOT NULL DEFAULT 0,
    "guestUsedBytes" BIGINT NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" DATE,
    "archiveNoticeAt" TIMESTAMPTZ,
    "deletedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Album_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Guest" (
    "id" UUID NOT NULL,
    "albumId" UUID NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'GUEST',
    "name" TEXT,
    "tokenHash" TEXT NOT NULL,
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "files" INTEGER NOT NULL DEFAULT 0,
    "under16" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Guest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Photo" (
    "id" UUID NOT NULL,
    "albumId" UUID NOT NULL,
    "source" "Source" NOT NULL,
    "guestId" UUID,
    "kind" "MediaKind" NOT NULL,
    "status" "MediaStatus" NOT NULL DEFAULT 'UPLOADING',
    "visibility" "Visibility" NOT NULL DEFAULT 'VISIBLE',
    "faceHidden" BOOLEAN NOT NULL DEFAULT false,
    "filename" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" BIGINT NOT NULL,
    "sha256" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "thumbhash" TEXT,
    "durationMs" INTEGER,
    "hls" BOOLEAN NOT NULL DEFAULT false,
    "takenAt" TIMESTAMPTZ,
    "sortAt" TIMESTAMPTZ NOT NULL,
    "secret" TEXT NOT NULL,
    "uploadId" TEXT,
    "hasLarge" BOOLEAN NOT NULL DEFAULT false,
    "facesDone" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMPTZ,
    "error" TEXT,
    "quarantinedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readyAt" TIMESTAMPTZ,

    CONSTRAINT "Photo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reaction" (
    "photoId" UUID NOT NULL,
    "guestId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Reaction_pkey" PRIMARY KEY ("photoId","guestId")
);

-- CreateTable
CREATE TABLE "Comment" (
    "id" UUID NOT NULL,
    "photoId" UUID NOT NULL,
    "guestId" UUID,
    "parentId" UUID,
    "role" "Role" NOT NULL DEFAULT 'GUEST',
    "body" TEXT NOT NULL,
    "visibility" "Visibility" NOT NULL DEFAULT 'VISIBLE',
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Selection" (
    "albumId" UUID NOT NULL,
    "photoId" UUID NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Selection_pkey" PRIMARY KEY ("albumId","photoId")
);

-- CreateTable
CREATE TABLE "Report" (
    "id" UUID NOT NULL,
    "albumId" UUID NOT NULL,
    "target" TEXT NOT NULL,
    "targetId" UUID NOT NULL,
    "guestId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "resolvedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Decision" (
    "id" UUID NOT NULL,
    "albumId" UUID NOT NULL,
    "target" TEXT NOT NULL,
    "targetId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Decision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegalNotice" (
    "id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "name" TEXT,
    "email" TEXT NOT NULL,
    "albumId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LegalNotice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subscriber" (
    "id" UUID NOT NULL,
    "albumId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'GUEST',
    "locale" TEXT NOT NULL,
    "unsubToken" TEXT NOT NULL,
    "consentAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unsubscribed" BOOLEAN NOT NULL DEFAULT false,
    "notifiedPeek" TIMESTAMPTZ,
    "notifiedFull" TIMESTAMPTZ,

    CONSTRAINT "Subscriber_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lead" (
    "id" UUID NOT NULL,
    "photographerId" UUID NOT NULL,
    "albumId" UUID,
    "name" TEXT NOT NULL,
    "contact" TEXT NOT NULL,
    "eventType" TEXT,
    "eventDate" DATE,
    "message" TEXT,
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Export" (
    "id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "albumId" UUID NOT NULL,
    "status" "ExportStatus" NOT NULL DEFAULT 'QUEUED',
    "photoIds" UUID[],
    "original" BOOLEAN NOT NULL DEFAULT false,
    "email" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'uk',
    "done" INTEGER NOT NULL DEFAULT 0,
    "parts" JSONB NOT NULL DEFAULT '[]',
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Export_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Face" (
    "id" UUID NOT NULL,
    "albumId" UUID NOT NULL,
    "photoId" UUID NOT NULL,
    "cropKey" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "size" INTEGER NOT NULL,

    CONSTRAINT "Face_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceEmbedding" (
    "faceId" UUID NOT NULL,
    "albumId" UUID NOT NULL,
    "photoId" UUID NOT NULL,
    "model" TEXT NOT NULL,
    "embedding" vector(128) NOT NULL,

    CONSTRAINT "FaceEmbedding_pkey" PRIMARY KEY ("faceId")
);

-- CreateTable
CREATE TABLE "FaceStop" (
    "id" UUID NOT NULL,
    "albumId" UUID NOT NULL,
    "embedding" vector(128) NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FaceStop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceMatch" (
    "guestId" UUID NOT NULL,
    "photoId" UUID NOT NULL,

    CONSTRAINT "FaceMatch_pkey" PRIMARY KEY ("guestId","photoId")
);

-- CreateTable
CREATE TABLE "DailyStat" (
    "albumId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "visitors" INTEGER NOT NULL DEFAULT 0,
    "searches" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "DailyStat_pkey" PRIMARY KEY ("albumId","day")
);

-- CreateIndex
CREATE UNIQUE INDEX "Photographer_email_key" ON "Photographer"("email");

-- CreateIndex
CREATE INDEX "Session_photographerId_idx" ON "Session"("photographerId");

-- CreateIndex
CREATE UNIQUE INDEX "Brand_customDomain_key" ON "Brand"("customDomain");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_externalId_key" ON "Subscription"("externalId");

-- CreateIndex
CREATE UNIQUE INDEX "Album_token_key" ON "Album"("token");

-- CreateIndex
CREATE UNIQUE INDEX "Album_liveToken_key" ON "Album"("liveToken");

-- CreateIndex
CREATE UNIQUE INDEX "Album_inviteToken_key" ON "Album"("inviteToken");

-- CreateIndex
CREATE UNIQUE INDEX "Album_mediaKey_key" ON "Album"("mediaKey");

-- CreateIndex
CREATE INDEX "Album_photographerId_createdAt_idx" ON "Album"("photographerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Guest_tokenHash_key" ON "Guest"("tokenHash");

-- CreateIndex
CREATE INDEX "Guest_albumId_idx" ON "Guest"("albumId");

-- CreateIndex
CREATE INDEX "Photo_albumId_source_status_visibility_sortAt_id_idx" ON "Photo"("albumId", "source", "status", "visibility", "sortAt", "id");

-- CreateIndex
CREATE INDEX "Photo_status_createdAt_idx" ON "Photo"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Photo_albumId_sha256_key" ON "Photo"("albumId", "sha256");

-- CreateIndex
CREATE INDEX "Comment_photoId_createdAt_idx" ON "Comment"("photoId", "createdAt");

-- CreateIndex
CREATE INDEX "Report_albumId_resolvedAt_idx" ON "Report"("albumId", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Report_target_targetId_guestId_key" ON "Report"("target", "targetId", "guestId");

-- CreateIndex
CREATE INDEX "Decision_albumId_createdAt_idx" ON "Decision"("albumId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Subscriber_unsubToken_key" ON "Subscriber"("unsubToken");

-- CreateIndex
CREATE UNIQUE INDEX "Subscriber_albumId_email_key" ON "Subscriber"("albumId", "email");

-- CreateIndex
CREATE INDEX "Lead_photographerId_createdAt_idx" ON "Lead"("photographerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Export_token_key" ON "Export"("token");

-- CreateIndex
CREATE INDEX "Face_photoId_idx" ON "Face"("photoId");

-- CreateIndex
CREATE INDEX "Face_albumId_idx" ON "Face"("albumId");

-- CreateIndex
CREATE INDEX "FaceEmbedding_albumId_idx" ON "FaceEmbedding"("albumId");

-- CreateIndex
CREATE INDEX "FaceStop_albumId_idx" ON "FaceStop"("albumId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_photographerId_fkey" FOREIGN KEY ("photographerId") REFERENCES "Photographer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthToken" ADD CONSTRAINT "AuthToken_photographerId_fkey" FOREIGN KEY ("photographerId") REFERENCES "Photographer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Brand" ADD CONSTRAINT "Brand_photographerId_fkey" FOREIGN KEY ("photographerId") REFERENCES "Photographer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_photographerId_fkey" FOREIGN KEY ("photographerId") REFERENCES "Photographer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Album" ADD CONSTRAINT "Album_photographerId_fkey" FOREIGN KEY ("photographerId") REFERENCES "Photographer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Guest" ADD CONSTRAINT "Guest_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Photo" ADD CONSTRAINT "Photo_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Photo" ADD CONSTRAINT "Photo_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reaction" ADD CONSTRAINT "Reaction_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "Photo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reaction" ADD CONSTRAINT "Reaction_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "Photo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Selection" ADD CONSTRAINT "Selection_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Selection" ADD CONSTRAINT "Selection_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "Photo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscriber" ADD CONSTRAINT "Subscriber_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_photographerId_fkey" FOREIGN KEY ("photographerId") REFERENCES "Photographer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Export" ADD CONSTRAINT "Export_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Face" ADD CONSTRAINT "Face_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Face" ADD CONSTRAINT "Face_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "Photo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceEmbedding" ADD CONSTRAINT "FaceEmbedding_faceId_fkey" FOREIGN KEY ("faceId") REFERENCES "Face"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceStop" ADD CONSTRAINT "FaceStop_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceMatch" ADD CONSTRAINT "FaceMatch_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceMatch" ADD CONSTRAINT "FaceMatch_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "Photo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyStat" ADD CONSTRAINT "DailyStat_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

