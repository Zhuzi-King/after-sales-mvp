import { z } from "zod";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import type { PolicyUser } from "../auth/permissions";
import { assertDeviceLookupAccess } from "./access";

export const deviceSnLookupQuerySchema = z.object({
  serialNo: z.string()
    .trim()
    .min(1, "设备 SN 不能为空")
    .max(100, "设备 SN 不能超过 100 个字符")
    .regex(/^[\x21-\x7e]+$/, "设备 SN 只能包含非空白的可见字符")
    .transform((value) => value.toUpperCase()),
}).strict();

export type DeviceSnLookupSummary = {
  deviceId: string;
  serialNo: string;
  productSeries: string;
  model: string | null;
  customerId: string;
  customerName: string;
  storeId: string;
  storeName: string;
  storeAddress: string;
  storeContactName: string | null;
  storeContactPhone: string | null;
};

export async function lookupDeviceBySerialNo(
  user: PolicyUser,
  input: unknown,
): Promise<DeviceSnLookupSummary> {
  assertDeviceLookupAccess(user);
  const { serialNo } = deviceSnLookupQuerySchema.parse(input);
  const device = await getPrismaClient().device.findFirst({
    where: {
      serialNo,
      status: "ACTIVE",
      store: {
        status: "ACTIVE",
        customer: { status: "ACTIVE" },
      },
    },
    select: {
      id: true,
      serialNo: true,
      productSeries: true,
      model: true,
      store: {
        select: {
          id: true,
          name: true,
          address: true,
          contactName: true,
          contactPhone: true,
          customer: { select: { id: true, name: true } },
        },
      },
    },
  });
  if (!device) {
    throw new ApiError(404, "DEVICE_NOT_FOUND", "未找到启用的设备档案");
  }
  return {
    deviceId: device.id,
    serialNo: device.serialNo,
    productSeries: device.productSeries,
    model: device.model,
    customerId: device.store.customer.id,
    customerName: device.store.customer.name,
    storeId: device.store.id,
    storeName: device.store.name,
    storeAddress: device.store.address,
    storeContactName: device.store.contactName,
    storeContactPhone: device.store.contactPhone,
  };
}
