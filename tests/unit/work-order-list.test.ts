import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { listWorkOrdersQuerySchema } from "../../src/modules/work-orders/list";
import { buildWorkOrderListWhere } from "../../src/modules/work-orders/list-service";

function user(role: PolicyUser["role"], id = `${role.toLowerCase()}-1`): PolicyUser {
  return { id, role };
}

function apiError(action: () => void) {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error("Expected an ApiError");
}

describe("work order list query validation", () => {
  it("applies paging defaults and normalizes text filters", () => {
    const parsed = listWorkOrdersQuerySchema.parse({
      serialNo: "  t31-sn-a  ",
      orderNo: "  wo-20261223-abc123  ",
      status: "IN_SERVICE",
      source: "TECHNICIAN_MANUAL",
      priority: "HIGH",
      page: "2",
      pageSize: "50",
    });
    expect(parsed).toMatchObject({
      serialNo: "T31-SN-A",
      orderNo: "WO-20261223-ABC123",
      status: "IN_SERVICE",
      source: "TECHNICIAN_MANUAL",
      priority: "HIGH",
      page: 2,
      pageSize: 50,
    });
    expect(listWorkOrdersQuerySchema.parse({})).toMatchObject({ page: 1, pageSize: 20 });
  });

  it("treats blank optional filters as omitted", () => {
    const parsed = listWorkOrdersQuerySchema.parse({
      orderType: "",
      status: "",
      source: "",
      assigneeId: "",
      priority: "",
      storeId: "",
      serialNo: "   ",
      orderNo: "",
      dateFrom: "",
      dateTo: "",
    });
    expect(parsed).toMatchObject({
      orderType: undefined,
      status: undefined,
      source: undefined,
      assigneeId: undefined,
      priority: undefined,
      storeId: undefined,
      serialNo: undefined,
      orderNo: undefined,
      dateFrom: undefined,
      dateTo: undefined,
      page: 1,
      pageSize: 20,
    });
  });

  it("rejects invalid enums, UUIDs, dates and inverted date ranges", () => {
    expect(() => listWorkOrdersQuerySchema.parse({ orderType: "PRINTER" })).toThrow();
    expect(() => listWorkOrdersQuerySchema.parse({ status: "UNKNOWN" })).toThrow();
    expect(() => listWorkOrdersQuerySchema.parse({ source: "PHONE" })).toThrow();
    expect(() => listWorkOrdersQuerySchema.parse({ priority: "CRITICAL" })).toThrow();
    expect(() => listWorkOrdersQuerySchema.parse({ assigneeId: "not-a-uuid" })).toThrow();
    expect(() => listWorkOrdersQuerySchema.parse({ storeId: "not-a-uuid" })).toThrow();
    expect(() => listWorkOrdersQuerySchema.parse({ page: "0" })).toThrow();
    expect(() => listWorkOrdersQuerySchema.parse({ pageSize: "101" })).toThrow();
    expect(() => listWorkOrdersQuerySchema.parse({ dateFrom: "2026-02-30" })).toThrow();
    expect(() => listWorkOrdersQuerySchema.parse({ dateFrom: "2026-12-25", dateTo: "2026-12-24" }))
      .toThrow("结束日期不能早于开始日期");
  });
});

describe("work order list data scope and filters", () => {
  const emptyQuery = listWorkOrdersQuerySchema.parse({});

  it("leaves administrators and customer service unscoped", () => {
    expect(buildWorkOrderListWhere(user("ADMIN"), emptyQuery)).toEqual({});
    expect(buildWorkOrderListWhere(user("CUSTOMER_SERVICE"), emptyQuery)).toEqual({});
  });

  it("restricts technicians to current and historically assigned orders", () => {
    const where = buildWorkOrderListWhere(user("TECHNICIAN", "tech-self"), emptyQuery);
    expect(where).toEqual({
      AND: [
        {
          OR: [
            { assigneeId: "tech-self" },
            { events: { some: { toAssigneeId: "tech-self" } } },
          ],
        },
      ],
    });
  });

  it("intersects technician scope with an explicit assignee filter", () => {
    const assigneeId = "11111111-1111-4111-8111-111111111111";
    const query = listWorkOrdersQuerySchema.parse({ assigneeId });
    const where = buildWorkOrderListWhere(user("TECHNICIAN", "tech-self"), query);
    expect(where).toEqual({
      AND: [
        {
          OR: [
            { assigneeId: "tech-self" },
            { events: { some: { toAssigneeId: "tech-self" } } },
          ],
        },
        { assigneeId },
      ],
    });
  });

  it("rejects warehouse list access", () => {
    const error = apiError(() => buildWorkOrderListWhere(user("WAREHOUSE"), emptyQuery));
    expect(error.status).toBe(403);
    expect(error.code).toBe("FORBIDDEN");
  });

  it("combines list filters with timezone-aware created-date boundaries", () => {
    const assigneeId = "33333333-3333-4333-8333-333333333333";
    const storeId = "44444444-4444-4444-8444-444444444444";
    const query = listWorkOrdersQuerySchema.parse({
      orderType: "REPAIR",
      status: "PENDING_DISPATCH",
      source: "SERVICE_MANUAL",
      assigneeId,
      priority: "URGENT",
      storeId,
      orderNo: "wo-2026",
      serialNo: " t31-sn ",
      dateFrom: "2026-12-23",
      dateTo: "2026-12-24",
    });
    const where = buildWorkOrderListWhere(user("ADMIN"), query);
    expect(where).toEqual({
      AND: expect.arrayContaining([
        { orderType: "REPAIR" },
        { status: "PENDING_DISPATCH" },
        { source: "SERVICE_MANUAL" },
        { assigneeId },
        { priority: "URGENT" },
        { storeId },
        { orderNo: { contains: "WO-2026", mode: "insensitive" } },
        {
          OR: [
            { serialNoSnapshot: { contains: "T31-SN", mode: "insensitive" } },
            { device: { is: { serialNo: { contains: "T31-SN", mode: "insensitive" } } } },
          ],
        },
        {
          createdAt: {
            gte: new Date("2026-12-22T16:00:00.000Z"),
            lt: new Date("2026-12-24T16:00:00.000Z"),
          },
        },
      ]),
    });
  });
});
