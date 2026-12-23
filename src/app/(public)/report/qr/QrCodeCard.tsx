"use client";

import { QRCode } from "antd";
import { useRef } from "react";

type QrCodeCardProps = {
  reportUrl: string;
};

export function QrCodeCard({ reportUrl }: QrCodeCardProps) {
  const frameRef = useRef<HTMLDivElement>(null);

  function handleDownloadSvg() {
    const svg = frameRef.current?.querySelector("svg");
    if (!svg) return;
    if (!svg.getAttribute("xmlns")) {
      svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    }
    const source = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${source}`], {
      type: "image/svg+xml;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "after-sales-report-qr.svg";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="qr-card">
      <p className="qr-card-title">扫码报修</p>
      <p className="qr-card-subtitle">使用手机扫描二维码，填写自助收银机维修信息</p>
      <div className="qr-card-frame" ref={frameRef}>
        <QRCode
          aria-label="公司通用报修二维码"
          value={reportUrl}
          type="svg"
          size={252}
          errorLevel="M"
          bordered={false}
          bgColor="#ffffff"
        />
      </div>
      <p className="qr-url" aria-label="报修页面地址">{reportUrl}</p>
      <div className="qr-actions qr-print-hide">
        <button type="button" onClick={() => window.print()}>打印二维码</button>
        <button type="button" onClick={handleDownloadSvg}>下载 SVG</button>
      </div>
    </div>
  );
}
