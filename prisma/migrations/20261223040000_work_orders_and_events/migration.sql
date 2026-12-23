-- CreateEnum
CREATE TYPE "WorkOrderType" AS ENUM ('REPAIR', 'INSPECTION', 'INSTALLATION');

-- CreateEnum
CREATE TYPE "WorkOrderSource" AS ENUM ('CUSTOMER_QR', 'SERVICE_MANUAL', 'TECHNICIAN_MANUAL');

-- CreateEnum
CREATE TYPE "WorkOrderCreatorType" AS ENUM ('CUSTOMER', 'USER');

-- CreateEnum
CREATE TYPE "WorkOrderStatus" AS ENUM ('PENDING_CONFIRM', 'PENDING_DISPATCH', 'PENDING_ACCEPT', 'PENDING_VISIT', 'IN_SERVICE', 'PENDING_REVIEW', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WorkOrderPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "ServiceType" AS ENUM ('IN_WARRANTY', 'OUT_OF_WARRANTY');

-- CreateEnum
CREATE TYPE "HandlingMethod" AS ENUM ('ONSITE', 'REMOTE', 'OTHER');

-- CreateEnum
CREATE TYPE "CancelType" AS ENUM ('DUPLICATE', 'INVALID', 'TEST', 'OTHER');

-- CreateEnum
CREATE TYPE "AttachmentCategory" AS ENUM ('REPORT', 'SERVICE', 'PART_IMAGE', 'OTHER');

-- CreateTable
CREATE TABLE "work_orders" (
    "id" UUID NOT NULL,
    "order_no" TEXT NOT NULL,
    "order_type" "WorkOrderType" NOT NULL,
    "source" "WorkOrderSource" NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "creator_type" "WorkOrderCreatorType" NOT NULL,
    "created_by" UUID,
    "creator_name_snapshot" TEXT NOT NULL,
    "customer_id" UUID,
    "store_id" UUID,
    "device_id" UUID,
    "store_name_input" TEXT NOT NULL,
    "serial_no_snapshot" TEXT NOT NULL,
    "product_series" TEXT,
    "product_model" TEXT,
    "status" "WorkOrderStatus" NOT NULL DEFAULT 'PENDING_CONFIRM',
    "contact_name" TEXT NOT NULL,
    "contact_phone" TEXT NOT NULL,
    "service_address" TEXT NOT NULL,
    "fault_description" TEXT NOT NULL,
    "priority" "WorkOrderPriority" NOT NULL DEFAULT 'NORMAL',
    "expected_visit_at" TIMESTAMP(3),
    "service_type" "ServiceType",
    "handling_method" "HandlingMethod",
    "fee_amount" DECIMAL(12,2),
    "assignee_id" UUID,
    "dispatched_by" UUID,
    "dispatched_at" TIMESTAMP(3),
    "confirmed_by" UUID,
    "confirmed_at" TIMESTAMP(3),
    "accepted_at" TIMESTAMP(3),
    "arrived_at" TIMESTAMP(3),
    "submitted_review_at" TIMESTAMP(3),
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMP(3),
    "review_note" TEXT,
    "completed_at" TIMESTAMP(3),
    "cancel_type" "CancelType",
    "cancel_reason" TEXT,
    "previous_order_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "work_orders_order_no_check" CHECK ("order_no" ~ '^WO-[0-9]{8}-[A-Z0-9]{6}$'),
    CONSTRAINT "work_orders_idempotency_key_check" CHECK (char_length("idempotency_key") BETWEEN 1 AND 128),
    CONSTRAINT "work_orders_creator_check" CHECK (
        ("creator_type" = 'CUSTOMER' AND "created_by" IS NULL AND "source" = 'CUSTOMER_QR')
        OR ("creator_type" = 'USER' AND "created_by" IS NOT NULL AND "source" IN ('SERVICE_MANUAL', 'TECHNICIAN_MANUAL'))
    ),
    CONSTRAINT "work_orders_creator_name_snapshot_check" CHECK (char_length(btrim("creator_name_snapshot")) BETWEEN 1 AND 100),
    CONSTRAINT "work_orders_store_name_input_check" CHECK (char_length(btrim("store_name_input")) BETWEEN 1 AND 200),
    CONSTRAINT "work_orders_serial_no_snapshot_check" CHECK ("serial_no_snapshot" = btrim("serial_no_snapshot") AND char_length("serial_no_snapshot") BETWEEN 1 AND 100),
    CONSTRAINT "work_orders_fee_amount_check" CHECK ("fee_amount" IS NULL OR "fee_amount" >= 0),
    CONSTRAINT "work_orders_version_check" CHECK ("version" >= 0)
);

-- CreateTable
CREATE TABLE "work_order_events" (
    "id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "from_status" "WorkOrderStatus",
    "to_status" "WorkOrderStatus",
    "from_assignee_id" UUID,
    "to_assignee_id" UUID,
    "actor_id" UUID,
    "actor_name_snapshot" TEXT NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_order_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "work_order_events_action_check" CHECK (char_length(btrim("action")) BETWEEN 1 AND 64),
    CONSTRAINT "work_order_events_actor_name_snapshot_check" CHECK (char_length(btrim("actor_name_snapshot")) BETWEEN 1 AND 100)
);

-- CreateTable
CREATE TABLE "attachments" (
    "id" UUID NOT NULL,
    "work_order_id" UUID,
    "part_id" UUID,
    "category" "AttachmentCategory" NOT NULL,
    "storage_key" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "attachments_owner_check" CHECK (
        ("work_order_id" IS NOT NULL AND "part_id" IS NULL)
        OR ("work_order_id" IS NULL AND "part_id" IS NOT NULL)
    ),
    CONSTRAINT "attachments_part_image_check" CHECK ("category" <> 'PART_IMAGE' OR "part_id" IS NOT NULL),
    CONSTRAINT "attachments_storage_key_check" CHECK (char_length(btrim("storage_key")) BETWEEN 1 AND 512),
    CONSTRAINT "attachments_original_name_check" CHECK (char_length("original_name") BETWEEN 1 AND 255),
    CONSTRAINT "attachments_mime_type_check" CHECK (char_length(btrim("mime_type")) BETWEEN 1 AND 128),
    CONSTRAINT "attachments_size_bytes_check" CHECK ("size_bytes" > 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "work_orders_order_no_key" ON "work_orders"("order_no");

-- CreateIndex
CREATE UNIQUE INDEX "work_orders_idempotency_key_key" ON "work_orders"("idempotency_key");

-- CreateIndex
CREATE INDEX "work_orders_order_type_idx" ON "work_orders"("order_type");

-- CreateIndex
CREATE INDEX "work_orders_source_idx" ON "work_orders"("source");

-- CreateIndex
CREATE INDEX "work_orders_status_created_at_idx" ON "work_orders"("status", "created_at");

-- CreateIndex
CREATE INDEX "work_orders_device_id_idx" ON "work_orders"("device_id");

-- CreateIndex
CREATE INDEX "work_orders_serial_no_snapshot_idx" ON "work_orders"("serial_no_snapshot");

-- CreateIndex
CREATE INDEX "work_orders_serial_no_normalized_idx" ON "work_orders"((upper(btrim("serial_no_snapshot"))));

-- CreateIndex
CREATE INDEX "work_orders_assignee_id_status_idx" ON "work_orders"("assignee_id", "status");

-- CreateIndex
CREATE INDEX "work_orders_created_at_idx" ON "work_orders"("created_at");

-- CreateIndex
CREATE INDEX "work_orders_customer_id_idx" ON "work_orders"("customer_id");

-- CreateIndex
CREATE INDEX "work_orders_store_id_idx" ON "work_orders"("store_id");

-- CreateIndex
CREATE INDEX "work_order_events_work_order_id_created_at_idx" ON "work_order_events"("work_order_id", "created_at");

-- CreateIndex
CREATE INDEX "work_order_events_actor_id_created_at_idx" ON "work_order_events"("actor_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "attachments_storage_key_key" ON "attachments"("storage_key");

-- CreateIndex
CREATE INDEX "attachments_work_order_id_idx" ON "attachments"("work_order_id");

-- CreateIndex
CREATE INDEX "attachments_part_id_category_idx" ON "attachments"("part_id", "category");

-- CreateIndex
CREATE UNIQUE INDEX "attachments_part_image_unique_idx" ON "attachments"("part_id") WHERE "category" = 'PART_IMAGE';

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_dispatched_by_fkey" FOREIGN KEY ("dispatched_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_confirmed_by_fkey" FOREIGN KEY ("confirmed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_previous_order_id_fkey" FOREIGN KEY ("previous_order_id") REFERENCES "work_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_from_assignee_id_fkey" FOREIGN KEY ("from_assignee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_to_assignee_id_fkey" FOREIGN KEY ("to_assignee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
