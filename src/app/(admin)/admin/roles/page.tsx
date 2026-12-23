import type { Metadata } from "next";
import { PERMISSION_LABELS, hasPermission, type Permission } from "@/modules/auth/permissions";
import { requireBackendPage } from "@/modules/auth/page-guards";
import { RoleMatrix, type RoleMatrixRow } from "./RoleMatrix";

export const metadata: Metadata = {
  title: "角色说明",
};

export default async function RolesPage() {
  await requireBackendPage("users:manage");
  const permissions = Object.keys(PERMISSION_LABELS) as Permission[];
  const rows: RoleMatrixRow[] = permissions.map((permission) => ({
    key: permission,
    permission: PERMISSION_LABELS[permission],
    admin: hasPermission("ADMIN", permission),
    service: hasPermission("CUSTOMER_SERVICE", permission),
    technician: hasPermission("TECHNICIAN", permission),
    warehouse: hasPermission("WAREHOUSE", permission),
  }));

  return (
    <div className="content-stack">
      <section className="page-heading">
        <span className="eyebrow">账号权限</span>
        <h1>角色说明</h1>
        <p>首版固定为管理员、客服、维修人员和库管四种角色。内部与外包维修人员功能权限一致，不提供自定义权限编辑器。</p>
      </section>
      <section className="matrix-panel">
        <RoleMatrix rows={rows} />
      </section>
      <section className="page-note">
        <strong>权限在后端执行</strong>
        <p>导航只显示当前角色可进入的页面；接口仍会独立校验角色、记录数据范围和业务状态，隐藏按钮不属于权限控制。</p>
      </section>
    </div>
  );
}
