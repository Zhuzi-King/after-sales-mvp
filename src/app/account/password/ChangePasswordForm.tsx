"use client";

import { signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function ChangePasswordForm() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const currentPassword = String(form.get("currentPassword") ?? "");
    const newPassword = String(form.get("newPassword") ?? "");
    const confirmPassword = String(form.get("confirmPassword") ?? "");

    if (newPassword === currentPassword) {
      setError("新密码不能与当前密码相同");
      setPending(false);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      setPending(false);
      return;
    }

    try {
      const response = await fetch("/api/v1/auth/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setError(data?.error?.message ?? "修改密码失败");
        return;
      }
      await signOut({ redirect: false }).catch(() => undefined);
      router.replace("/login?passwordChanged=1");
      router.refresh();
    } catch {
      setError("网络异常，请稍后重试");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="login-form" onSubmit={submit}>
      <label>
        当前密码
        <input name="currentPassword" type="password" autoComplete="current-password" required minLength={8} maxLength={128} />
      </label>
      <label>
        新密码
        <input name="newPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
      </label>
      <label>
        确认新密码
        <input name="confirmPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
      </label>
      {error && <p role="alert" className="form-error">{error}</p>}
      <button type="submit" disabled={pending}>{pending ? "提交中…" : "修改密码"}</button>
    </form>
  );
}
