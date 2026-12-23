import { requireBackendPage } from "@/modules/auth/page-guards";
import { listWorkOrderFilterOptions, listWorkOrders } from "@/modules/work-orders/list-service";
import { WorkOrdersClient } from "./WorkOrdersClient";

export default async function WorkOrdersPage() {
  const user = await requireBackendPage("work-orders:read");
  const [orderResult, filterOptions] = await Promise.all([
    listWorkOrders(user, { pageSize: 20 }),
    listWorkOrderFilterOptions(),
  ]);

  return (
    <div className="content-stack">
      <section className="page-heading">
        <span className="eyebrow">工单中心</span>
        <h1>工单列表</h1>
        <p>按类型、状态、来源、负责人、优先级、创建日期、门店、设备 SN 和工单编号筛选；列表由服务端分页，查询范围沿用当前角色数据范围。</p>
      </section>
      <WorkOrdersClient
        initialOrders={orderResult}
        filterOptions={filterOptions}
      />
    </div>
  );
}
