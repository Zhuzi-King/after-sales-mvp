import { requireBackendPage } from "@/modules/auth/page-guards";
import { listPendingRepairOrders } from "@/modules/work-orders/pending-review-service";
import { PendingRepairsClient } from "./PendingRepairsClient";

export default async function PendingRepairsPage() {
  await requireBackendPage("work-orders:review");
  const initialList = await listPendingRepairOrders({ status: "PENDING_CONFIRM", pageSize: 20 });

  return (
    <div className="content-stack">
      <section className="page-heading">
        <span className="eyebrow">客服中心</span>
        <h1>待确认报修</h1>
        <p>查看通用码报修提交的资料快照、SN 匹配状态与疑似重复提示，并完成资料补齐、关联设备、确认进入待分派或作废。未关联启用设备或缺少必填字段的工单不能确认进入待分派；系统不会自动合并或删除疑似重复工单。</p>
      </section>
      <PendingRepairsClient initialList={initialList} />
    </div>
  );
}
