"use client";

import { Button, ConfigProvider, Drawer, Layout, Menu, type MenuProps } from "antd";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { LogoutButton } from "@/app/LogoutButton";
import type { NavigationGroup } from "@/modules/auth/navigation";

const { Content, Header, Sider } = Layout;

type AdminShellProps = {
  user: { name: string; roleLabel: string };
  groups: NavigationGroup[];
  unreadCount: number;
  children: ReactNode;
};

function activeNavigationHref(pathname: string, groups: NavigationGroup[]) {
  const hrefs = groups
    .flatMap((group) => group.items.map((item) => item.href))
    .sort((left, right) => right.length - left.length);
  return hrefs.find((href) => pathname === href || (href !== "/admin" && pathname.startsWith(`${href}/`)));
}

function navigationLabel(pathname: string, groups: NavigationGroup[]) {
  const active = activeNavigationHref(pathname, groups);
  return groups.flatMap((group) => group.items).find((item) => item.href === active)?.label ?? "管理后台";
}

function buildMenuItems(groups: NavigationGroup[]): MenuProps["items"] {
  const items: NonNullable<MenuProps["items"]> = [];
  groups.forEach((group, groupIndex) => {
    const links = group.items.map((item) => ({
      key: item.href,
      label: <Link href={item.href}>{item.label}</Link>,
    }));
    if (!group.title) {
      items.push(...links);
      return;
    }
    items.push({
      type: "group",
      key: `group-${groupIndex}`,
      label: group.title,
      children: links,
    });
  });
  return items;
}

export function AdminShell({ user, groups, unreadCount, children }: AdminShellProps) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuItems = buildMenuItems(groups);
  const activeKey = activeNavigationHref(pathname, groups);
  const selectedKeys = activeKey ? [activeKey] : [];

  return (
    <ConfigProvider theme={{ token: { colorPrimary: "#176b5b", borderRadius: 8, colorBgLayout: "#f3f5f7" } }}>
      <Layout className="admin-layout">
        <Sider width={252} theme="light" className="admin-sider admin-sidebar-desktop">
          <div className="admin-brand">
            <span className="admin-brand-mark">售后</span>
            <div>
              <strong>商超售后系统</strong>
              <span>{user.roleLabel}工作台</span>
            </div>
          </div>
          <Menu
            mode="inline"
            className="admin-menu"
            items={menuItems}
            selectedKeys={selectedKeys}
            onClick={() => setDrawerOpen(false)}
          />
        </Sider>
        <Layout>
          <Header className="admin-header">
            <div className="admin-header-title">
              <Button
                className="admin-mobile-trigger"
                onClick={() => setDrawerOpen(true)}
                aria-label="打开导航"
              >
                导航
              </Button>
              <strong>{navigationLabel(pathname, groups)}</strong>
            </div>
            <div className="admin-user">
              <Link className="notification-link" href="/admin/notifications" data-testid="admin-notifications-link">
                通知
                {unreadCount > 0 ? (
                  <span className="notification-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
                ) : null}
              </Link>
              <span>{user.name}</span>
              <span className="role-pill">{user.roleLabel}</span>
              <Link className="logout-button" href="/account/password">修改密码</Link>
              <LogoutButton />
            </div>
          </Header>
          <Content className="admin-content">{children}</Content>
        </Layout>
      </Layout>
      <Drawer
        title="功能导航"
        placement="left"
        width={288}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        className="admin-drawer"
      >
        <div className="admin-drawer-role">{user.name} · {user.roleLabel}</div>
        <Menu
          mode="inline"
          className="admin-menu"
          items={menuItems}
          selectedKeys={selectedKeys}
          onClick={() => setDrawerOpen(false)}
        />
      </Drawer>
    </ConfigProvider>
  );
}
