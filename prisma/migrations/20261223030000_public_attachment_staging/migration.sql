-- CreateEnum
CREATE TYPE "PublicAttachmentUploadStatus" AS ENUM ('STAGED', 'CONSUMED');

-- CreateTable
CREATE TABLE "public_attachment_uploads" (
    "id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "status" "PublicAttachmentUploadStatus" NOT NULL DEFAULT 'STAGED',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "public_attachment_uploads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "public_attachment_uploads_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "public_attachment_uploads_storage_key_check" CHECK ("storage_key" ~ '^public-report/staging/[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}\.(jpg|png|webp)$'),
    CONSTRAINT "public_attachment_uploads_original_name_check" CHECK (char_length("original_name") BETWEEN 1 AND 255),
    CONSTRAINT "public_attachment_uploads_mime_type_check" CHECK ("mime_type" IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT "public_attachment_uploads_size_bytes_check" CHECK ("size_bytes" > 0),
    CONSTRAINT "public_attachment_uploads_expires_at_check" CHECK ("expires_at" > "created_at"),
    CONSTRAINT "public_attachment_uploads_consumed_at_check" CHECK (("status" = 'CONSUMED' AND "consumed_at" IS NOT NULL) OR ("status" = 'STAGED' AND "consumed_at" IS NULL))
);

-- CreateTable
CREATE TABLE "public_upload_rate_limits" (
    "key_hash" TEXT NOT NULL,
    "window_started_at" TIMESTAMP(3) NOT NULL,
    "request_count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "public_upload_rate_limits_pkey" PRIMARY KEY ("key_hash"),
    CONSTRAINT "public_upload_rate_limits_key_hash_check" CHECK ("key_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "public_upload_rate_limits_request_count_check" CHECK ("request_count" >= 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "public_attachment_uploads_token_hash_key" ON "public_attachment_uploads"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "public_attachment_uploads_storage_key_key" ON "public_attachment_uploads"("storage_key");

-- CreateIndex
CREATE INDEX "public_attachment_uploads_status_expires_at_idx" ON "public_attachment_uploads"("status", "expires_at");

-- CreateIndex
CREATE INDEX "public_attachment_uploads_created_at_idx" ON "public_attachment_uploads"("created_at");
