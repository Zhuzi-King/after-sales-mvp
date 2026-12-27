"use client";

import { NavBar, TabBar } from "antd-mobile";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { LogoutButton } from "@/app/LogoutButton";
import { MOBILE_TABS } from "@/modules/auth/navigation";

type MobileShellProps = {
  user: { name: string; roleLabel: string; workerTypeLabel: string };
  unreadCount: number;
  children: ReactNode;
};

function activeMobileTab(pathname: string) {
  return [...MOBILE_TABS]
    .sort((left, right) => right.href.length - left.href.length)
    .find((tab) => pathname === tab.href || (tab.href !== "/m" && pathname.startsWith(`${tab.href}/`)))?.href
    ?? "/m";
}

export function MobileShell({ user, unreadCount, children }: MobileShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const activeKey = activeMobileTab(pathname);

  return (
    <div className="mobile-frame">
      <NavBar
        className="mobile-navbar"
        back={null}
        right={
          <div className="mobile-nav-actions">
            <Link className="logout-button" href="/account/password">修改密码</Link>
            <LogoutButton />
          </div>
        }
      >
        <Link className="mobile-brand" href="/m">售后移动端</Link>
      </NavBar>
      <div className="mobile-userline">
        <div>
          <span>{user.name}</span>
          <span> · {user.roleLabel} · {user.workerTypeLabel}</span>
        </div>
        <Link className="notification-link" href="/m/notifications" data-testid="mobile-notifications-link">
          通知
          {unreadCount > 0 ? (
            <span className="notification-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
          ) : null}
        </Link>
      </div>
      <main className="mobile-content">{children}</main>
      <div className="mobile-tabbar">
        <TabBar activeKey={activeKey} onChange={(key) => router.push(key)} safeArea>
          {MOBILE_TABS.map((tab) => <TabBar.Item key={tab.href} title={tab.label} />)}
        </TabBar>
      </div>
    </div>
  );
}
