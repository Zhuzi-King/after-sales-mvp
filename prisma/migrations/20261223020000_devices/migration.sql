-- CreateEnum
CREATE TYPE "DeviceStatus" AS ENUM ('ACTIVE', 'RETIRED');

-- CreateTable
CREATE TABLE "devices" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "device_code" TEXT NOT NULL,
    "serial_no" TEXT NOT NULL,
    "brand" TEXT,
    "product_series" TEXT NOT NULL,
    "model" TEXT,
    "installed_at" DATE,
    "warranty_start" DATE,
    "warranty_end" DATE,
    "status" "DeviceStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "devices_device_code_normalized_check" CHECK ("device_code" = upper(btrim("device_code")) AND char_length("device_code") > 0),
    CONSTRAINT "devices_serial_no_normalized_check" CHECK ("serial_no" = upper(btrim("serial_no")) AND char_length("serial_no") > 0),
    CONSTRAINT "devices_warranty_range_check" CHECK ("warranty_start" IS NULL OR "warranty_end" IS NULL OR "warranty_start" <= "warranty_end")
);

-- CreateIndex
CREATE UNIQUE INDEX "devices_device_code_key" ON "devices"("device_code");

-- CreateIndex
CREATE UNIQUE INDEX "devices_serial_no_key" ON "devices"("serial_no");

-- CreateIndex
CREATE INDEX "devices_store_id_idx" ON "devices"("store_id");

-- CreateIndex
CREATE INDEX "devices_status_idx" ON "devices"("status");

-- CreateIndex
CREATE INDEX "devices_store_id_status_idx" ON "devices"("store_id", "status");

-- CreateIndex
CREATE INDEX "devices_product_series_idx" ON "devices"("product_series");

-- CreateIndex
CREATE INDEX "devices_created_at_idx" ON "devices"("created_at");

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
