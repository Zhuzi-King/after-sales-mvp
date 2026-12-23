"use client";

import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function LoginForm() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const result = await signIn("credentials", {
      username: form.get("username"),
      password: form.get("password"),
      redirect: false,
    });
    setPending(false);
    if (result?.error) {
      setError(result.code === "rate_limited"
        ? "登录失败次数过多，请稍后重试"
        : "登录名或密码错误，或账号已停用");
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <form className="login-form" onSubmit={submit}>
      <label>
        登录名
        <input name="username" autoComplete="username" required maxLength={64} />
      </label>
      <label>
        密码
        <input name="password" type="password" autoComplete="current-password" required minLength={8} maxLength={128} />
      </label>
      {error && <p role="alert" className="form-error">{error}</p>}
      <button type="submit" disabled={pending}>{pending ? "登录中…" : "登录"}</button>
    </form>
  );
}
