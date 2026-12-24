-- CreateTable
CREATE TABLE "service_record_drafts" (
    "id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "technician_id" UUID NOT NULL,
    "result" "ServiceResult",
    "actual_fault" TEXT,
    "solution" TEXT,
    "notes" TEXT,
    "client_revision" INTEGER NOT NULL DEFAULT 1,
    "work_order_version" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_record_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_record_write_requests" (
    "id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "technician_id" UUID NOT NULL,
    "idempotency_key" UUID NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_record_write_requests_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "attachments" ADD COLUMN "upload_key" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "service_record_drafts_work_order_id_key" ON "service_record_drafts"("work_order_id");

-- CreateIndex
CREATE INDEX "service_record_drafts_technician_id_updated_at_idx" ON "service_record_drafts"("technician_id", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "service_record_write_requests_work_order_id_technician_id_ke_key" ON "service_record_write_requests"("work_order_id", "technician_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "attachments_work_order_id_uploaded_by_upload_key_key" ON "attachments"("work_order_id", "uploaded_by", "upload_key");

-- AddForeignKey
ALTER TABLE "service_record_drafts" ADD CONSTRAINT "service_record_drafts_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_record_drafts" ADD CONSTRAINT "service_record_drafts_technician_id_fkey" FOREIGN KEY ("technician_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_record_write_requests" ADD CONSTRAINT "service_record_write_requests_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_record_write_requests" ADD CONSTRAINT "service_record_write_requests_technician_id_fkey" FOREIGN KEY ("technician_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
