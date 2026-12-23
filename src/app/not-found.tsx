import Link from "next/link";

export default function NotFound() {
  return (
    <main className="state-shell">
      <section className="state-panel">
        <span className="eyebrow">404</span>
        <h1>页面不存在</h1>
        <p>当前地址没有对应页面，或该入口不在你的角色范围内。</p>
        <Link className="primary-link" href="/">返回入口</Link>
      </section>
    </main>
  );
}
