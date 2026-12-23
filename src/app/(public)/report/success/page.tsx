import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isValidWorkOrderNo } from "@/modules/work-orders/order-number";

export const metadata: Metadata = {
  title: "报修提交成功",
};

type ReportSuccessPageProps = {
  searchParams: Promise<{ orderNo?: string | string[] }>;
};

function getAfterSalesContact() {
  return process.env.AFTER_SALES_CONTACT?.trim() || "请联系您的售后对接人";
}

export default async function ReportSuccessPage({ searchParams }: ReportSuccessPageProps) {
  const { orderNo } = await searchParams;
  if (!isValidWorkOrderNo(orderNo)) {
    redirect("/report");
  }

  return (
    <section className="public-panel report-success-panel">
      <span className="eyebrow">报修提交成功</span>
      <h1>报修信息已提交</h1>
      <p className="public-lead">我们已经收到您的报修信息，售后人员会尽快与您联系。</p>
      <div className="report-success-number">
        <span>报修编号</span>
        <strong>{orderNo}</strong>
      </div>
      <div className="public-info-box">
        <h2>售后联系方式</h2>
        <p className="report-success-contact">{getAfterSalesContact()}</p>
      </div>
    </section>
  );
}
