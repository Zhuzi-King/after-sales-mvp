-- CreateEnum
CREATE TYPE "ServiceResult" AS ENUM ('COMPLETED', 'NOT_COMPLETED');

-- CreateTable
CREATE TABLE "service_records" (
    "id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "technician_id" UUID NOT NULL,
    "result" "ServiceResult" NOT NULL,
    "actual_fault" TEXT,
    "solution" TEXT,
    "notes" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL,
    "submitted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_records_work_order_id_key" ON "service_records"("work_order_id");

-- CreateIndex
CREATE INDEX "service_records_technician_id_updated_at_idx" ON "service_records"("technician_id", "updated_at");

-- AddForeignKey
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_records" ADD CONSTRAINT "service_records_technician_id_fkey" FOREIGN KEY ("technician_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
