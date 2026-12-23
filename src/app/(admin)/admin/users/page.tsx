import { requireBackendPage } from "@/modules/auth/page-guards";
import { listUsers } from "@/modules/users/service";
import { UsersClient } from "./UsersClient";

export default async function UsersPage() {
  await requireBackendPage("users:manage");
  const result = await listUsers({});
  const users = result.users.map((user) => ({
    ...user,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  }));

  return (
    <div className="content-stack">
      <section className="page-heading">
        <span className="eyebrow">账号权限</span>
        <h1>用户管理</h1>
        <p>仅管理员可操作。角色变更、停用和密码重置会记录审计并使相关旧会话失效。</p>
      </section>
      <UsersClient initialUsers={users} />
    </div>
  );
}
