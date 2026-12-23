"use client";

import { useEffect } from "react";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="state-shell">
      <section className="state-panel" role="alert">
        <span className="eyebrow">页面异常</span>
        <h1>暂时无法打开页面</h1>
        <p>系统没有返回内部错误详情。可以重试；如果问题持续出现，请联系管理员。</p>
        <button className="primary-link" type="button" onClick={() => retry()}>重试</button>
      </section>
    </main>
  );
}
