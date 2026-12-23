import { requireBackendPage } from "@/modules/auth/page-guards";
import { listCustomerOptions } from "@/modules/customers/service";
import { listDevices } from "@/modules/devices/service";
import { DevicesClient } from "./DevicesClient";

export default async function DevicesPage() {
  await requireBackendPage("customer-device:manage");
  const [deviceResult, customerResult] = await Promise.all([
    listDevices({ pageSize: 20 }),
    listCustomerOptions({ includeDisabled: true, limit: 200 }),
  ]);

  return (
    <div className="content-stack">
      <section className="page-heading">
        <span className="eyebrow">客服中心</span>
        <h1>设备档案</h1>
        <p>维护自助收银机的规范化 SN、产品系列、型号、所属门店与保修信息。停用设备保留历史记录，不能物理删除；设备迁移通过修改所属门店完成并记录审计。</p>
      </section>
      <DevicesClient
        initialDevices={{
          devices: deviceResult.devices.map((device) => ({
            id: device.id,
            storeId: device.storeId,
            store: device.store,
            deviceCode: device.deviceCode,
            serialNo: device.serialNo,
            brand: device.brand,
            productSeries: device.productSeries,
            model: device.model,
            installedAt: device.installedAt,
            warrantyStart: device.warrantyStart,
            warrantyEnd: device.warrantyEnd,
            status: device.status,
          })),
          total: deviceResult.total,
          page: deviceResult.page,
          pageSize: deviceResult.pageSize,
        }}
        initialCustomerOptions={customerResult.customers}
      />
    </div>
  );
}
