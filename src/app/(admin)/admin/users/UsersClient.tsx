"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type UserRow = {
  id: string;
  username: string;
  name: string;
  phone: string | null;
  role: "ADMIN" | "CUSTOMER_SERVICE" | "TECHNICIAN" | "WAREHOUSE";
  workerType: "INTERNAL" | "OUTSOURCED" | null;
  status: "ACTIVE" | "DISABLED";
  lastLoginAt: string | null;
};

const roleLabels = {
  ADMIN: "管理员",
  CUSTOMER_SERVICE: "客服",
  TECHNICIAN: "维修人员",
  WAREHOUSE: "库管",
};

async function apiRequest(url: string, options: RequestInit) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? "操作失败");
  return data;
}

export function UsersClient({ initialUsers }: { initialUsers: UserRow[] }) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formVersion, setFormVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const editingUser = initialUsers.find((user) => user.id === editingId);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const form = new FormData(event.currentTarget);
    const payload = {
      name: form.get("name"),
      phone: form.get("phone"),
      role: form.get("role"),
      workerType: form.get("workerType") || null,
    };
    try {
      await apiRequest(editingId ? `/api/v1/users/${editingId}` : "/api/v1/users", {
        method: editingId ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(editingId ? payload : {
          ...payload,
          username: form.get("username"),
          password: form.get("password"),
        }),
      });
      setEditingId(null);
      setFormVersion((value) => value + 1);
      setNotice(editingId ? "用户已更新" : "用户已创建");
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(user: UserRow) {
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/v1/users/${user.id}/${user.status === "ACTIVE" ? "disable" : "enable"}`, { method: "POST" });
      setNotice(user.status === "ACTIVE" ? "账号已停用" : "账号已启用");
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(user: UserRow) {
    const password = window.prompt(`为 ${user.name} 输入新密码（8–128 位）`);
    if (password === null) return;
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/v1/users/${user.id}/reset-password`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      setNotice("密码已重置，旧会话已失效");
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="user-management">
      <section className="user-form-card">
        <h2>{editingUser ? `编辑 ${editingUser.name}` : "新增用户"}</h2>
        <form key={`${editingId ?? "new"}-${formVersion}`} className="user-form" onSubmit={submit}>
          {!editingUser && <>
            <label>登录名<input name="username" required pattern="[a-z0-9._\-]{3,32}" placeholder="例如 technician.01" /></label>
            <label>初始密码<input name="password" type="password" required minLength={8} maxLength={128} /></label>
          </>}
          <label>姓名<input name="name" required maxLength={50} defaultValue={editingUser?.name ?? ""} /></label>
          <label>联系电话<input name="phone" maxLength={32} defaultValue={editingUser?.phone ?? ""} /></label>
          <label>角色<select name="role" defaultValue={editingUser?.role ?? "TECHNICIAN"}>{Object.entries(roleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>人员属性<select name="workerType" defaultValue={editingUser?.workerType ?? "INTERNAL"}><option value="INTERNAL">内部</option><option value="OUTSOURCED">外包</option></select></label>
          <div className="form-actions">
            <button type="submit" disabled={busy}>{editingUser ? "保存修改" : "创建用户"}</button>
            {editingUser && <button type="button" onClick={() => setEditingId(null)}>取消编辑</button>}
          </div>
        </form>
        {error && <p role="alert" className="form-error">{error}</p>}
        {notice && <p role="status" className="form-notice">{notice}</p>}
      </section>
      <div className="table-scroll">
        <table className="user-table">
          <thead><tr><th>登录名</th><th>姓名</th><th>角色</th><th>属性</th><th>状态</th><th>最近登录</th><th>操作</th></tr></thead>
          <tbody>
            {initialUsers.map((user) => (
              <tr key={user.id} data-testid={`user-${user.username}`}>
                <td>{user.username}</td><td>{user.name}</td><td>{roleLabels[user.role]}</td><td>{user.workerType === "INTERNAL" ? "内部" : user.workerType === "OUTSOURCED" ? "外包" : "—"}</td>
                <td>{user.status === "ACTIVE" ? "启用" : "停用"}</td><td>{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString("zh-CN") : "从未登录"}</td>
                <td className="row-actions">
                  <button type="button" disabled={busy} onClick={() => setEditingId(user.id)}>编辑</button>
                  <button type="button" disabled={busy} onClick={() => changeStatus(user)}>{user.status === "ACTIVE" ? "停用" : "启用"}</button>
                  <button type="button" disabled={busy} onClick={() => resetPassword(user)}>重置密码</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {initialUsers.length === 0 && <p className="empty-state">暂无用户</p>}
      </div>
    </div>
  );
}
