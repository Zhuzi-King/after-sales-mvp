import { normalizeSerialNoForMatch } from "./public-report";

export type WorkOrderReadinessRecord = {
  orderType: "REPAIR" | "INSPECTION" | "INSTALLATION";
  customerId: string | null;
  storeId: string | null;
  deviceId: string | null;
  device: {
    status: string;
    serialNo: string;
    storeId: string;
    store: { customerId: string };
  } | null;
  contactName: string;
  contactPhone: string;
  storeNameInput: string;
  serviceAddress: string;
  serialNoSnapshot: string;
  productSeries: string | null;
  faultDescription: string;
  serviceType: string | null;
  handlingMethod: string | null;
};

export function workOrderReadinessIssues(order: WorkOrderReadinessRecord): string[] {
  const issues: string[] = [];
  if (!order.deviceId || !order.device) {
    issues.push("关联设备档案");
  } else {
    if (order.device.status !== "ACTIVE") issues.push("关联设备处于启用状态");
    if (normalizeSerialNoForMatch(order.serialNoSnapshot) !== normalizeSerialNoForMatch(order.device.serialNo)) {
      issues.push("设备 SN 与设备档案一致");
    }
    if (order.storeId !== order.device.storeId) issues.push("门店归属与设备档案一致");
    if (order.customerId !== order.device.store.customerId) issues.push("客户归属与设备档案一致");
  }
  if (!order.contactName.trim()) issues.push("联系人");
  if (!order.contactPhone.trim()) issues.push("联系电话");
  if (!order.storeNameInput.trim()) issues.push("门店名称");
  if (!order.serviceAddress.trim()) issues.push("服务地址");
  if (!order.serialNoSnapshot.trim()) issues.push("设备 SN");
  if (!order.productSeries?.trim()) issues.push("产品系列");
  if (!order.faultDescription.trim()) issues.push("故障描述");
  if (order.orderType === "REPAIR" && !order.serviceType) issues.push("服务类型");
  if (!order.handlingMethod) issues.push("处理方式");
  return issues;
}
