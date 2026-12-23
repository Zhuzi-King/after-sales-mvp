import { requireMobilePage } from "@/modules/auth/page-guards";
import { TechnicianCreateClient } from "./TechnicianCreateClient";

export default async function MobileNewWorkOrderPage() {
  await requireMobilePage();

  return (
    <div className="tech-create-page">
      <section>
        <span className="eyebrow">自助建单</span>
        <h1>移动自助建单</h1>
        <p className="page-description">按设备 SN 查询最小设备摘要后填写工单信息。创建后系统在同一事务内自动指派本人为负责人并进入待接单，不会创建或修改客户、门店和设备档案；SN 未匹配启用设备时不能创建。</p>
      </section>
      <TechnicianCreateClient />
    </div>
  );
}
