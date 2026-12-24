import Link from "next/link";
import { MOBILE_DASHBOARD_SECTIONS } from "@/modules/auth/navigation";
import { requireMobilePage } from "@/modules/auth/page-guards";
import { getMobileTaskBoard } from "@/modules/work-orders/mobile-task-service";
import type { MobileTaskCounts, MobileTaskViewKey } from "@/modules/work-orders/mobile-tasks";

function taskStatusText(href: string, counts: MobileTaskCounts) {
  const viewByHref: Partial<Record<string, MobileTaskViewKey>> = {
    "/m/tasks": "all",
    "/m/tasks/accept": "accept",
    "/m/tasks/visit": "visit",
    "/m/tasks/service": "service",
    "/m/tasks/rejected": "rejected",
  };
  const view = viewByHref[href];
  if (!view) return null;
  if (view === "all") return `当前 ${counts.active} 单 · 历史 ${counts.history} 单`;
  return `${counts[view]} 单`;
}

export default async function MobileHomePage() {
  const user = await requireMobilePage();
  const board = await getMobileTaskBoard(user, "all");
  return (
    <div className="mobile-stack">
      <section>
        <span className="eyebrow">我的工作台</span>
        <h1>现场服务入口</h1>
        <p className="page-description">当前已开放维修、巡检、安装三类自助建单和本人任务处理；配件申请和退库将在对应业务任务中接入真实数据。</p>
      </section>
      {MOBILE_DASHBOARD_SECTIONS.map((section) => (
        <section className="mobile-section-card" key={section.title}>
          <h2>{section.title}</h2>
          <div className="mobile-link-list">
            {section.items.map((item) => (
              <Link href={item.href} key={item.href}>
                <strong>{item.label}</strong>
                <span>{taskStatusText(item.href, board.counts) ?? item.plannedTask ?? "可使用"}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
