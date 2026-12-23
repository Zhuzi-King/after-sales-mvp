import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { getUniversalReportUrl } from "@/modules/work-orders/public-url";
import { QrCodeCard } from "./QrCodeCard";

export const metadata: Metadata = {
  title: "通用报修二维码",
};

export default async function PublicReportQrPage() {
  const reportUrl = getUniversalReportUrl(await headers());

  return (
    <section className="public-panel report-qr-panel">
      <span className="eyebrow">公司通用报修二维码</span>
      <h1>通用报修入口</h1>
      <p className="public-lead">
        此二维码可在各门店统一张贴，客户扫码后直接打开公开报修页面。二维码只包含报修页面地址，不包含门店、设备或数据库标识。
      </p>
      <QrCodeCard reportUrl={reportUrl} />
      <p className="public-hint qr-print-hide">
        二维码地址由当前访问域名生成，请在公司正式对外域名下打开本页后打印或下载。
        <Link className="public-inline-link" href="/report">返回报修页</Link>
      </p>
    </section>
  );
}
