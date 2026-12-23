import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "设备报修",
};

export default function PublicReportPage() {
  return (
    <section className="public-panel">
      <span className="eyebrow">客户通用报修入口</span>
      <h1>自助收银机设备报修</h1>
      <p className="public-lead">此页面是公司通用二维码可使用的公开入口布局。当前仅完成基础页面，尚未开放报修提交。</p>
      <div className="public-status">
        <strong>公开表单将在任务 T2.3 开放</strong>
        <p>后续需要填写联系人、电话、门店、服务地址、设备 SN 和故障描述，可补充图片；工单类型由系统固定为维修。</p>
      </div>
      <div className="public-info-box">
        <h2>报修前可先准备</h2>
        <ul className="public-check-list">
          <li>现场联系人和联系电话</li>
          <li>门店名称与服务地址</li>
          <li>设备机身或标签上的序列号 SN</li>
          <li>故障现象说明，以及可选的现场照片</li>
        </ul>
      </div>
      <p className="public-hint">本页面不查询历史工单、设备档案、费用或内部记录，也不会自动创建客户、门店或设备档案。</p>
    </section>
  );
}
