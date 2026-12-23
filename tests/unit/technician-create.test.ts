import { describe, expect, it } from "vitest";
import type { UserRole } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import { getMobilePage } from "../../src/modules/auth/navigation";
import { assertTechnicianSelfWorkOrderCreator } from "../../src/modules/work-orders/access";
import {
  TECHNICIAN_SELF_DISPATCH_MARKER,
  TECHNICIAN_WORK_ORDER_EVENT_ACTION,
  createTechnicianWorkOrderSchema,
} from "../../src/modules/work-orders/technician-create-service";

function technicianPayload(overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
    orderType: "REPAIR",
    serialNo: "  t210-sn-001  ",
    contactName: "现场联系人",
    contactPhone: "13800000001",
    storeNameInput: "T210 门店",
    serviceAddress: "T210 地址",
    faultDescription: "收银机黑屏无法启动",
    expectedVisitAt: "2026-12-24T09:30",
    priority: "HIGH",
    serviceType: "OUT_OF_WARRANTY",
    handlingMethod: "ONSITE",
    feeAmount: "88.5",
    ...overrides,
  };
}

describe("technician self work order schema", () => {
  it("normalizes SN, fee and optional fields for REPAIR", () => {
    expect(createTechnicianWorkOrderSchema.parse(technicianPayload())).toMatchObject({
      idempotencyKey: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      orderType: "REPAIR",
      serialNo: "T210-SN-001",
      priority: "HIGH",
      expectedVisitAt: "2026-12-24T09:30",
      serviceType: "OUT_OF_WARRANTY",
      handlingMethod: "ONSITE",
      feeAmount: "88.50",
    });
    expect(createTechnicianWorkOrderSchema.parse(technicianPayload({
      feeAmount: "",
      expectedVisitAt: "",
      priority: undefined,
    }))).toMatchObject({
      expectedVisitAt: null,
      priority: undefined,
      feeAmount: null,
    });
  });

  it("requires service type and handling method for REPAIR", () => {
    expect(() => createTechnicianWorkOrderSchema.parse(technicianPayload({
      serviceType: "",
      handlingMethod: "",
    }))).toThrow();
    expect(() => createTechnicianWorkOrderSchema.parse(technicianPayload({
      serviceType: null,
    }))).toThrow();
    expect(() => createTechnicianWorkOrderSchema.parse(technicianPayload({
      handlingMethod: null,
    }))).toThrow();
  });

  it("applies inspection and installation type rules", () => {
    const inspection = createTechnicianWorkOrderSchema.parse(technicianPayload({
      orderType: "INSPECTION",
      serviceType: "",
      handlingMethod: "",
      feeAmount: "",
    }));
    expect(inspection).toMatchObject({
      orderType: "INSPECTION",
      serviceType: null,
      handlingMethod: null,
      feeAmount: null,
    });
    const inspectionDefault = createTechnicianWorkOrderSchema.parse(technicianPayload({
      orderType: "INSPECTION",
      serviceType: "",
      handlingMethod: "ONSITE",
      feeAmount: null,
    }));
    expect(inspectionDefault.handlingMethod).toBe("ONSITE");
    expect(() => createTechnicianWorkOrderSchema.parse(technicianPayload({
      orderType: "INSPECTION",
      serviceType: "IN_WARRANTY",
      handlingMethod: "ONSITE",
      feeAmount: null,
    }))).toThrow();
    expect(() => createTechnicianWorkOrderSchema.parse(technicianPayload({
      orderType: "INSPECTION",
      serviceType: null,
      handlingMethod: "ONSITE",
      feeAmount: "10",
    }))).toThrow();

    const installation = createTechnicianWorkOrderSchema.parse(technicianPayload({
      orderType: "INSTALLATION",
      serviceType: null,
      handlingMethod: "ONSITE",
      feeAmount: "0",
    }));
    expect(installation).toMatchObject({
      orderType: "INSTALLATION",
      serviceType: null,
      handlingMethod: "ONSITE",
      feeAmount: "0.00",
    });
    const installationDefault = createTechnicianWorkOrderSchema.parse(technicianPayload({
      orderType: "INSTALLATION",
      serviceType: "",
      handlingMethod: "",
      feeAmount: null,
    }));
    expect(installationDefault).toMatchObject({ serviceType: null, handlingMethod: null, feeAmount: null });
  });

  it("rejects forged archive ids, status, source and assignee fields", () => {
    for (const extra of [
      { customerId: "11111111-1111-4111-8111-111111111111" },
      { storeId: "11111111-1111-4111-8111-111111111111" },
      { deviceId: "11111111-1111-4111-8111-111111111111" },
      { source: "SERVICE_MANUAL" },
      { status: "PENDING_ACCEPT" },
      { assigneeId: "11111111-1111-4111-8111-111111111111" },
      { dispatchedBy: "11111111-1111-4111-8111-111111111111" },
      { createdBy: "11111111-1111-4111-8111-111111111111" },
    ]) {
      expect(() => createTechnicianWorkOrderSchema.parse(technicianPayload(extra))).toThrow();
    }
    expect(() => createTechnicianWorkOrderSchema.parse(technicianPayload({ serialNo: "   " }))).toThrow();
    expect(() => createTechnicianWorkOrderSchema.parse(technicianPayload({ serialNo: "SN 001" }))).toThrow();
    expect(() => createTechnicianWorkOrderSchema.parse(technicianPayload({ idempotencyKey: "bad-key" }))).toThrow();
    expect(() => createTechnicianWorkOrderSchema.parse(technicianPayload({ idempotencyKey: undefined }))).toThrow();
  });
});

describe("technician self creation policy and navigation", () => {
  it("allows only technicians to use self creation", () => {
    expect(() => assertTechnicianSelfWorkOrderCreator({ id: "tech-1", role: "TECHNICIAN" })).not.toThrow();
    for (const role of ["ADMIN", "CUSTOMER_SERVICE", "WAREHOUSE"] as const) {
      let error: unknown;
      try {
        assertTechnicianSelfWorkOrderCreator({ id: `${role}-1`, role: role as UserRole });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: 403, code: "FORBIDDEN" });
    }
  });

  it("defines the self-assigned event action, automatic marker and implemented mobile entry", () => {
    expect(TECHNICIAN_WORK_ORDER_EVENT_ACTION).toBe("TECHNICIAN_CREATE_SELF_ASSIGNED");
    expect(TECHNICIAN_SELF_DISPATCH_MARKER).toBe("本人（自动）");
    expect(getMobilePage("/m/work-orders/new")).toMatchObject({
      href: "/m/work-orders/new",
      plannedTask: null,
    });
  });
});
