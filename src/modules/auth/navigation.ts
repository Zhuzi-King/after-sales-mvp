import type { UserRole } from "../../generated/prisma/client";
import { hasPermission, type Permission } from "./permissions";

export const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: "管理员",
  CUSTOMER_SERVICE: "客服",
  TECHNICIAN: "维修人员",
  WAREHOUSE: "库管",
};

export type NavigationItem = {
  href: string;
  label: string;
  description: string;
  permission: Permission | null;
  plannedTask: string | null;
};

export type NavigationGroup = {
  title: string;
  items: NavigationItem[];
};

const BACKEND_GROUPS: NavigationGroup[] = [
  {
    title: "",
    items: [
      {
        href: "/admin",
        label: "工作台",
        description: "按当前角色展示可进入的工作区域",
        permission: null,
        plannedTask: null,
      },
    ],
  },
  {
    title: "客服中心",
    items: [
      {
        href: "/admin/repairs/pending",
        label: "待确认报修",
        description: "通用码报修、SN 匹配、资料补齐、确认或作废",
        permission: "work-orders:review",
        plannedTask: null,
      },
      {
        href: "/admin/work-orders/new",
        label: "手工创建工单",
        description: "客服或管理员创建维修、巡检、安装工单",
        permission: "work-orders:create",
        plannedTask: null,
      },
      {
        href: "/admin/customers",
        label: "客户与门店",
        description: "基础客户和门店档案，不包含客户运营扩展",
        permission: "customer-device:manage",
        plannedTask: null,
      },
      {
        href: "/admin/devices",
        label: "设备档案",
        description: "设备 SN、产品系列、型号、门店归属与保修信息",
        permission: "customer-device:manage",
        plannedTask: null,
      },
    ],
  },
  {
    title: "工单中心",
    items: [
      {
        href: "/admin/work-orders",
        label: "工单列表",
        description: "三类工单的筛选、分页与角色数据范围",
        permission: "work-orders:read",
        plannedTask: "T3.1",
      },
      {
        href: "/admin/reports",
        label: "工单统计",
        description: "状态、来源、人员和门店维度的基础统计",
        permission: "reports:read",
        plannedTask: "T3.9",
      },
    ],
  },
  {
    title: "备件管理",
    items: [
      {
        href: "/admin/parts",
        label: "配件档案与品类",
        description: "备件档案、品类、主图和安全库存",
        permission: "parts:read",
        plannedTask: "T4.1",
      },
      {
        href: "/admin/inventory/main",
        label: "主仓库存",
        description: "主仓当前数量与低库存信息",
        permission: "inventory:read",
        plannedTask: "T4.13",
      },
      {
        href: "/admin/inventory/technicians",
        label: "人员持有库存",
        description: "维修人员当前持有数量及出库明细追溯",
        permission: "inventory:manage",
        plannedTask: "T4.13",
      },
      {
        href: "/admin/part-requests",
        label: "配件申请与出库",
        description: "申请、部分出库、办理意见和办理记录",
        permission: "part-requests:process",
        plannedTask: "T4.7",
      },
      {
        href: "/admin/stock-receipts",
        label: "入库管理",
        description: "初始入库、采购到货登记和其他入库",
        permission: "inventory:manage",
        plannedTask: "T4.4",
      },
      {
        href: "/admin/part-returns",
        label: "退库管理",
        description: "退库申请、库管确认和主仓回补",
        permission: "part-requests:process",
        plannedTask: "T4.11",
      },
      {
        href: "/admin/inventory/ledger",
        label: "库存流水",
        description: "按配件、人员、业务类型和日期查询变化",
        permission: "inventory:manage",
        plannedTask: "T4.13",
      },
    ],
  },
  {
    title: "账号权限",
    items: [
      {
        href: "/admin/users",
        label: "用户管理",
        description: "新增、编辑、角色分配、停用和密码重置",
        permission: "users:manage",
        plannedTask: null,
      },
      {
        href: "/admin/roles",
        label: "角色说明",
        description: "查看四种固定角色权限矩阵，不提供自定义角色",
        permission: "users:manage",
        plannedTask: null,
      },
      {
        href: "/admin/audit",
        label: "操作日志",
        description: "查询账号、客户设备和库存敏感操作",
        permission: "audit:read",
        plannedTask: "T5.1",
      },
    ],
  },
];

export function getBackendNavigation(role: UserRole): NavigationGroup[] {
  if (role === "TECHNICIAN") return [];
  return BACKEND_GROUPS.map((group) => ({
    title: group.title,
    items: group.items.filter((item) => item.permission === null || hasPermission(role, item.permission)),
  })).filter((group) => group.items.length > 0);
}

export function getVisibleBackendItem(role: UserRole, path: string): NavigationItem | null {
  const item = getBackendNavigation(role)
    .flatMap((group) => group.items)
    .find((item) => item.href === path);
  return item ?? null;
}

export function getHomePathForRole(role: UserRole) {
  return role === "TECHNICIAN" ? "/m" : "/admin";
}

export const MOBILE_TABS = [
  { href: "/m", label: "工作台" },
  { href: "/m/tasks", label: "我的任务" },
  { href: "/m/parts", label: "配件" },
] as const;

export type MobilePage = {
  href: string;
  label: string;
  description: string;
  plannedTask: string | null;
};

export const MOBILE_PAGES: MobilePage[] = [
  {
    href: "/m/tasks",
    label: "我的任务",
    description: "查看待接单、待上门、服务中和验收驳回的本人工单",
    plannedTask: "T3.5",
  },
  {
    href: "/m/parts",
    label: "配件",
    description: "仅访问本人配件申请、持有库存和库存流水",
    plannedTask: "T4.6",
  },
  {
    href: "/m/work-orders/new",
    label: "自助建单",
    description: "维修、巡检、安装三类移动建单并自动指派本人",
    plannedTask: null,
  },
  {
    href: "/m/tasks/accept",
    label: "待接单",
    description: "查看当前负责人为本人且等待接单的工单",
    plannedTask: "T3.5",
  },
  {
    href: "/m/tasks/visit",
    label: "待上门",
    description: "查看已接单并等待到场的本人工单",
    plannedTask: "T3.5",
  },
  {
    href: "/m/tasks/service",
    label: "服务中",
    description: "查看正在服务的本人工单并登记服务记录",
    plannedTask: "T3.5",
  },
  {
    href: "/m/tasks/rejected",
    label: "验收驳回",
    description: "查看验收驳回后需要补充处理的工单",
    plannedTask: "T3.5",
  },
  {
    href: "/m/parts/requests/new",
    label: "配件申请",
    description: "为本人当前工单申请配件或提交日常补货申请",
    plannedTask: "T4.5",
  },
  {
    href: "/m/parts/requests",
    label: "我的申请记录",
    description: "查看本人配件申请、出库进度和申请明细",
    plannedTask: "T4.6",
  },
  {
    href: "/m/parts/stock",
    label: "我的持有库存",
    description: "仅查看当前由本人持有的配件数量",
    plannedTask: "T4.13",
  },
  {
    href: "/m/parts/ledger",
    label: "我的库存流水",
    description: "仅查看本人库存变化和对应业务单据",
    plannedTask: "T4.13",
  },
  {
    href: "/m/parts/returns/new",
    label: "退库申请",
    description: "引用真实出库明细提交本人配件退库申请",
    plannedTask: "T4.11",
  },
];

export const MOBILE_DASHBOARD_SECTIONS = [
  {
    title: "工单任务",
    items: MOBILE_PAGES.filter((page) => page.href.startsWith("/m/work-orders") || page.href === "/m/tasks" || (page.href.startsWith("/m/tasks/") && page.href !== "/m/tasks")),
  },
  {
    title: "配件",
    items: MOBILE_PAGES.filter((page) => page.href.startsWith("/m/parts/")),
  },
];

export function getMobilePage(path: string) {
  return MOBILE_PAGES.find((page) => page.href === path) ?? null;
}
