import Link from "next/link";
import { MOBILE_DASHBOARD_SECTIONS } from "@/modules/auth/navigation";

export default function MobileHomePage() {
  return (
    <div className="mobile-stack">
      <section>
        <span className="eyebrow">我的工作台</span>
        <h1>现场服务入口</h1>
        <p className="page-description">当前已开放维修、巡检、安装三类自助建单；任务处理、配件申请和退库将在对应业务任务中接入真实数据。</p>
      </section>
      {MOBILE_DASHBOARD_SECTIONS.map((section) => (
        <section className="mobile-section-card" key={section.title}>
          <h2>{section.title}</h2>
          <div className="mobile-link-list">
            {section.items.map((item) => (
              <Link href={item.href} key={item.href}>
                <strong>{item.label}</strong>
                <span>{item.plannedTask ?? "可使用"}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
