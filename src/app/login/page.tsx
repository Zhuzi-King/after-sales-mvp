import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/modules/auth/current-user";
import { getHomePathForRole } from "@/modules/auth/navigation";
import { LoginForm } from "./LoginForm";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ passwordChanged?: string }> }) {
  const user = await getCurrentUser();
  if (user) redirect(getHomePathForRole(user.role));
  const { passwordChanged } = await searchParams;

  return (
    <main className="login-shell">
      <section className="login-panel">
        <span className="login-badge">售后系统 MVP</span>
        <h1>内部账号登录</h1>
        <p>仅限启用的售后内部账号。维修人员登录后进入移动端，其他角色进入管理后台。</p>
        {passwordChanged === "1" && <p role="status" className="form-notice">密码已修改，请使用新密码重新登录。</p>}
        <LoginForm />
        <Link className="login-back-link" href="/report">返回客户报修入口</Link>
      </section>
    </main>
  );
}
