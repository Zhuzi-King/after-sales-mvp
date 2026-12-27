import { describe, expect, it } from "vitest";
import {
  MOBILE_DASHBOARD_SECTIONS,
  MOBILE_PAGES,
  MOBILE_TABS,
  getBackendNavigation,
  getHomePathForRole,
  getMobilePage,
  getVisibleBackendItem,
} from "../../src/modules/auth/navigation";

function labelsFor(role: "ADMIN" | "CUSTOMER_SERVICE" | "TECHNICIAN" | "WAREHOUSE") {
  return getBackendNavigation(role).flatMap((group) => group.items.map((item) => item.label));
}

describe("role-based navigation", () => {
  it("gives administrators every backend area", () => {
    expect(getBackendNavigation("ADMIN").map((group) => group.title)).toEqual([
      "",
      "客服中心",
      "工单中心",
      "备件管理",
      "账号权限",
    ]);
    expect(labelsFor("ADMIN")).toHaveLength(17);
    expect(labelsFor("ADMIN")).toEqual(expect.arrayContaining(["用户管理", "角色说明", "操作日志"]));
  });

  it("hides account management and personnel inventory from customer service", () => {
    expect(getBackendNavigation("CUSTOMER_SERVICE").map((group) => group.title)).toEqual([
      "",
      "客服中心",
      "工单中心",
      "备件管理",
    ]);
    expect(labelsFor("CUSTOMER_SERVICE")).toEqual(expect.arrayContaining([
      "待确认报修",
      "手工创建工单",
      "客户与门店",
      "设备档案",
      "工单列表",
      "工单统计",
      "配件档案与品类",
      "主仓库存",
    ]));
    expect(labelsFor("CUSTOMER_SERVICE")).not.toEqual(expect.arrayContaining([
      "用户管理",
      "角色说明",
      "操作日志",
      "人员持有库存",
      "库存流水",
      "入库管理",
    ]));
  });

  it("limits warehouse staff to the workbench and part inventory areas", () => {
    expect(getBackendNavigation("WAREHOUSE").map((group) => group.title)).toEqual(["", "备件管理"]);
    expect(labelsFor("WAREHOUSE")).toEqual([
      "工作台",
      "配件档案与品类",
      "主仓库存",
      "人员持有库存",
      "配件申请与出库",
      "入库管理",
      "退库管理",
      "库存流水",
    ]);
  });

  it("gives technicians no backend navigation and sends them to mobile", () => {
    expect(getBackendNavigation("TECHNICIAN")).toEqual([]);
    expect(getVisibleBackendItem("TECHNICIAN", "/admin/work-orders")).toBeNull();
    expect(getHomePathForRole("TECHNICIAN")).toBe("/m");
    expect(getHomePathForRole("ADMIN")).toBe("/admin");
    expect(getHomePathForRole("CUSTOMER_SERVICE")).toBe("/admin");
    expect(getHomePathForRole("WAREHOUSE")).toBe("/admin");
  });

  it("does not expose an unauthorized backend item by direct path", () => {
    expect(getVisibleBackendItem("CUSTOMER_SERVICE", "/admin/users")).toBeNull();
    expect(getVisibleBackendItem("CUSTOMER_SERVICE", "/admin/inventory/technicians")).toBeNull();
    expect(getVisibleBackendItem("WAREHOUSE", "/admin/customers")).toBeNull();
    expect(getVisibleBackendItem("WAREHOUSE", "/admin/devices")).toBeNull();
    expect(getVisibleBackendItem("CUSTOMER_SERVICE", "/admin/devices")?.plannedTask).toBeNull();
    expect(getVisibleBackendItem("CUSTOMER_SERVICE", "/admin/work-orders")?.plannedTask).toBeNull();
    expect(getVisibleBackendItem("CUSTOMER_SERVICE", "/admin/reports")?.plannedTask).toBeNull();
    expect(getVisibleBackendItem("WAREHOUSE", "/admin/reports")).toBeNull();
    expect(getVisibleBackendItem("WAREHOUSE", "/admin/inventory/ledger")?.label).toBe("库存流水");
  });
});

describe("technician mobile navigation", () => {
  it("has three unique primary tabs and a valid target for every dashboard link", () => {
    expect(MOBILE_TABS.map((tab) => tab.label)).toEqual(["工作台", "我的任务", "配件"]);
    const hrefs = MOBILE_PAGES.map((page) => page.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const tab of MOBILE_TABS.slice(1)) {
      expect(getMobilePage(tab.href)?.label).toBe(tab.label);
    }
    for (const section of MOBILE_DASHBOARD_SECTIONS) {
      expect(section.items.length).toBeGreaterThan(0);
      for (const item of section.items) {
        const page = getMobilePage(item.href);
        expect(page).not.toBeNull();
        expect(page?.plannedTask === null || Boolean(page?.plannedTask)).toBe(true);
      }
    }
    expect(getMobilePage("/m/work-orders/new")?.plannedTask).toBeNull();
    for (const href of ["/m/tasks", "/m/tasks/accept", "/m/tasks/visit", "/m/tasks/service", "/m/tasks/rejected"]) {
      expect(getMobilePage(href)?.plannedTask).toBeNull();
    }
    expect(getMobilePage("/admin/users")).toBeNull();
  });
});
