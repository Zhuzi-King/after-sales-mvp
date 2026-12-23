import Link from "next/link";
import type { ReactNode } from "react";
import { getCurrentUser } from "@/modules/auth/current-user";
import { getHomePathForRole } from "@/modules/auth/navigation";

export default async function PublicLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();

  return (
    <div className="public-shell">
      <header className="public-header">
        <Link className="public-brand" href="/report">
          <span className="admin-brand-mark">售后</span>
          <span>自助收银机售后服务</span>
        </Link>
        <Link className="public-nav-link" href={user ? getHomePathForRole(user.role) : "/login"}>
          {user ? "进入工作台" : "内部账号登录"}
        </Link>
      </header>
      <main className="public-main">{children}</main>
      <footer className="public-footer">商超自助收银机售后系统</footer>
    </div>
  );
}
