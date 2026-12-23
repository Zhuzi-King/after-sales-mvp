import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/modules/auth/current-user";
import { ROLE_LABELS, getHomePathForRole } from "@/modules/auth/navigation";
import { ChangePasswordForm } from "./ChangePasswordForm";

export const metadata: Metadata = {
  title: "修改密码",
};

export default async function ChangePasswordPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  return (
    <main className="login-shell">
      <section className="login-panel">
        <span className="login-badge">{user.name} · {ROLE_LABELS[user.role]}</span>
        <h1>修改密码</h1>
        <p>修改成功后，当前及其他设备上的登录会话将全部失效，请使用新密码重新登录。</p>
        <ChangePasswordForm />
        <Link className="login-back-link" href={getHomePathForRole(user.role)}>返回工作台</Link>
      </section>
    </main>
  );
}
