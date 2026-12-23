import { requireBackendPage } from "@/modules/auth/page-guards";
import { ManualCreateClient } from "./ManualCreateClient";

export default async function ManualWorkOrderPage() {
  await requireBackendPage("work-orders:create");

  return (
    <div className="content-stack">
      <section className="page-heading">
        <span className="eyebrow">客服中心</span>
        <h1>手工创建工单</h1>
        <p>客服或管理员选择客户、门店和设备后创建维修、巡检或安装工单，创建后直接进入待分派。库管和维修人员不能使用此页面。</p>
      </section>
      <ManualCreateClient />
    </div>
  );
}
