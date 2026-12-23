import type { UserRole } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";

export type PolicyUser = {
  id: string;
  role: UserRole;
};

export type Permission =
  | "users:manage"
  | "work-orders:read"
  | "work-orders:read-part-summary"
  | "work-orders:create"
  | "work-orders:dispatch"
  | "work-orders:operate"
  | "work-orders:review"
  | "customer-device:manage"
  | "device:lookup-by-sn"
  | "parts:read"
  | "parts:manage"
  | "inventory:read"
  | "inventory:manage"
  | "part-requests:create"
  | "part-requests:process"
  | "reports:read"
  | "audit:read";

export const ROLE_PERMISSIONS = {
  ADMIN: [
    "users:manage",
    "work-orders:read",
    "work-orders:create",
    "work-orders:dispatch",
    "work-orders:review",
    "customer-device:manage",
    "device:lookup-by-sn",
    "parts:read",
    "parts:manage",
    "inventory:read",
    "inventory:manage",
    "part-requests:create",
    "part-requests:process",
    "reports:read",
    "audit:read",
  ],
  CUSTOMER_SERVICE: [
    "work-orders:read",
    "work-orders:create",
    "work-orders:dispatch",
    "work-orders:review",
    "customer-device:manage",
    "device:lookup-by-sn",
    "parts:read",
    "inventory:read",
    "reports:read",
  ],
  TECHNICIAN: [
    "work-orders:read",
    "work-orders:create",
    "work-orders:operate",
    "device:lookup-by-sn",
    "parts:read",
    "inventory:read",
    "part-requests:create",
  ],
  WAREHOUSE: [
    "work-orders:read-part-summary",
    "parts:read",
    "parts:manage",
    "inventory:read",
    "inventory:manage",
    "part-requests:process",
  ],
} as const satisfies Record<UserRole, readonly Permission[]>;

export const PERMISSION_LABELS: Record<Permission, string> = {
  "users:manage": "用户管理",
  "work-orders:read": "查看完整工单",
  "work-orders:read-part-summary": "查看配件处理所需工单摘要",
  "work-orders:create": "手工或自助创建工单",
  "work-orders:dispatch": "分派与改派工单",
  "work-orders:operate": "接单与服务操作",
  "work-orders:review": "客服确认与验收",
  "customer-device:manage": "维护客户、门店与设备档案",
  "device:lookup-by-sn": "按 SN 查询必要设备摘要",
  "parts:read": "查看备件档案",
  "parts:manage": "维护备件档案",
  "inventory:read": "查看库存",
  "inventory:manage": "办理库存事务",
  "part-requests:create": "提交配件申请",
  "part-requests:process": "办理配件申请与退库",
  "reports:read": "查看基础统计与导出",
  "audit:read": "查看操作日志",
};

export function hasPermission(role: UserRole, permission: Permission) {
  return (ROLE_PERMISSIONS[role] as readonly Permission[]).includes(permission);
}

export function assertPermission(user: PolicyUser, permission: Permission) {
  if (!hasPermission(user.role, permission)) {
    throw new ApiError(403, "FORBIDDEN", "当前角色无权执行此操作");
  }
}
