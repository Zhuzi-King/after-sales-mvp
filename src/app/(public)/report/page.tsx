import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { getPublicUploadConfig } from "@/modules/attachments/public-upload-config";
import { formatBytes } from "@/modules/attachments/public-upload";
import { ReportForm } from "./ReportForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "设备报修",
  description: "商超自助收银机公开报修入口",
};

export default function PublicReportPage() {
  const uploadConfig = getPublicUploadConfig();
  return (
    <section className="public-panel public-report-panel">
      <span className="eyebrow">客户通用报修入口</span>
      <h1>自助收银机设备报修</h1>
      <p className="public-lead">
        请填写现场联系人、门店与服务地址、设备 SN 和故障描述。带 <span className="report-required" aria-hidden="true">*</span> 的项目为必填，产品系列、期望上门时间和现场照片为可选。
      </p>
      <ReportForm
        photoLimits={{ maxFiles: uploadConfig.maxFiles, maxFileBytes: uploadConfig.maxFileBytes }}
        initialIdempotencyKey={randomUUID()}
      />
      <div className="public-info-box">
        <h2>填写说明</h2>
        <ul className="public-check-list">
          <li>设备 SN 请以设备机身或标签上的原文为准，不需要注册设备档案。</li>
          <li>门店名称和服务地址用于售后人员联系与安排上门，请尽量填写完整。</li>
          <li>
            可上传现场照片，支持 JPEG、PNG、WebP，最多 {uploadConfig.maxFiles} 张、单张不超过 {formatBytes(uploadConfig.maxFileBytes)}；照片仅存入私有暂存区，提交后绑定到本次工单，不会公开展示。
          </li>
          <li>提交后会按设备 SN 匹配启用中的设备档案；SN 未匹配也会登记为待客服确认工单，不会自动创建或修改客户、门店和设备档案。</li>
        </ul>
      </div>
      <p className="public-hint">
        本页面不查询历史工单、设备档案、内部费用或保修结论，也不会自动创建或修改客户、门店和设备档案。
        <Link className="public-inline-link" href="/report/qr">查看/打印公司通用报修二维码</Link>
      </p>
    </section>
  );
}
