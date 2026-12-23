import Link from "next/link";
import { ROLE_LABELS, getBackendNavigation } from "@/modules/auth/navigation";
import { requireBackendPage } from "@/modules/auth/page-guards";

export default async function AdminHomePage() {
  const user = await requireBackendPage();
  const groups = getBackendNavigation(user.role).filter((group) => group.title);

  return (
    <div className="content-stack">
      <section className="page-heading">
        <span className="eyebrow">工作台</span>
        <h1>{ROLE_LABELS[user.role]}工作台</h1>
        <p>以下入口按当前账号角色显示。业务功能将按阶段实现，未完成页面不会提供虚假数据或提交操作。</p>
      </section>
      <section className="workspace-groups" aria-label="可用工作区域">
        {groups.map((group) => (
          <article className="workspace-card" key={group.title}>
            <h2>{group.title}</h2>
            <ul>
              {group.items.map((item) => (
                <li key={item.href}>
                  <Link href={item.href}>{item.label}</Link>
                  <span>{item.description}</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </section>
    </div>
  );
}
