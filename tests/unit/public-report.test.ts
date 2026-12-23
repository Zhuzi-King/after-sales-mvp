import { describe, expect, it } from "vitest";
import { generateWorkOrderNo, isValidWorkOrderNo } from "../../src/modules/work-orders/order-number";
import {
  PUBLIC_REPORT_FORM_FIELDS,
  PUBLIC_REPORT_ORDER_TYPE,
  PUBLIC_REPORT_PHOTO_TYPES,
  PUBLIC_REPORT_REQUIRED_FIELDS,
  PUBLIC_REPORT_SOURCE,
  normalizeSerialNoForMatch,
  parsePublicReportInput,
  parsePublicReportSubmission,
  publicReportInputSchema,
  publicReportSubmissionSchema,
  toExpectedVisitAtDate,
} from "../../src/modules/work-orders/public-report";
import {
  buildUniversalReportUrl,
  getUniversalReportUrl,
  resolvePublicOrigin,
} from "../../src/modules/work-orders/public-url";

const validReport = {
  contactName: "  张师傅  ",
  contactPhone: " 13800000000 ",
  storeName: " 测试超市一店 ",
  serviceAddress: " 测试路 1 号 ",
  serialNo: " sn-AbC-001 ",
  productSeries: " 自助收银 X 系列 ",
  faultDescription: " 扫码后屏幕不亮 ",
  expectedVisitAt: "2026-12-24T09:30",
};

function headers(values: Record<string, string>) {
  const normalized = new Map(Object.entries(values).map(([key, value]) => [key.toLowerCase(), value]));
  return { get: (name: string) => normalized.get(name.toLowerCase()) ?? null };
}

describe("public repair report validation", () => {
  it("normalizes public fields and fixes the order type and source on the server", () => {
    const parsed = parsePublicReportInput(validReport);

    expect(parsed).toEqual({
      orderType: "REPAIR",
      source: "CUSTOMER_QR",
      contactName: "张师傅",
      contactPhone: "13800000000",
      storeName: "测试超市一店",
      serviceAddress: "测试路 1 号",
      serialNo: "sn-AbC-001",
      productSeries: "自助收银 X 系列",
      faultDescription: "扫码后屏幕不亮",
      expectedVisitAt: "2026-12-24T09:30",
    });
    expect(PUBLIC_REPORT_ORDER_TYPE).toBe("REPAIR");
    expect(PUBLIC_REPORT_SOURCE).toBe("CUSTOMER_QR");
  });

  it("treats product series, expected visit time and photos as optional", () => {
    const parsed = parsePublicReportInput({
      ...validReport,
      productSeries: "   ",
      expectedVisitAt: "",
    });

    expect(parsed.productSeries).toBeNull();
    expect(parsed.expectedVisitAt).toBeNull();
    expect(PUBLIC_REPORT_PHOTO_TYPES).toEqual(["image/jpeg", "image/png", "image/webp"]);
    expect(PUBLIC_REPORT_REQUIRED_FIELDS).not.toContain("productSeries");
    expect(PUBLIC_REPORT_REQUIRED_FIELDS).not.toContain("expectedVisitAt");
    expect(PUBLIC_REPORT_FORM_FIELDS).not.toContain("photos");
  });

  it("requires every public mandatory field", () => {
    expect(PUBLIC_REPORT_REQUIRED_FIELDS).toEqual([
      "contactName",
      "contactPhone",
      "storeName",
      "serviceAddress",
      "serialNo",
      "faultDescription",
    ]);
    for (const field of PUBLIC_REPORT_REQUIRED_FIELDS) {
      expect(() => publicReportInputSchema.parse({ ...validReport, [field]: "   " })).toThrow();
      expect(() => publicReportInputSchema.parse({ ...validReport, [field]: undefined })).toThrow();
    }
  });

  it("rejects client supplied order types and unknown fields", () => {
    expect(() => publicReportInputSchema.parse({ ...validReport, orderType: "REPAIR" })).toThrow();
    expect(() => publicReportInputSchema.parse({ ...validReport, orderType: "INSPECTION" })).toThrow();
    expect(() => publicReportInputSchema.parse({ ...validReport, photos: [] })).toThrow();
  });

  it("rejects invalid SN, text lengths and expected visit times", () => {
    expect(() => publicReportInputSchema.parse({ ...validReport, serialNo: "SN 001" })).toThrow();
    expect(() => publicReportInputSchema.parse({ ...validReport, contactPhone: "1".repeat(33) })).toThrow();
    expect(() => publicReportInputSchema.parse({ ...validReport, faultDescription: "x".repeat(2001) })).toThrow();
    expect(() => publicReportInputSchema.parse({ ...validReport, expectedVisitAt: "2026-02-30T09:30" })).toThrow();
    expect(() => publicReportInputSchema.parse({ ...validReport, expectedVisitAt: "2026-12-24 09:30" })).toThrow();
    expect(() => publicReportInputSchema.parse({ ...validReport, expectedVisitAt: "2026-12-24T24:00" })).toThrow();
  });

  it("requires a valid idempotency key and distinct upload tokens for submissions", () => {
    const token = "A".repeat(43);
    const idempotencyKey = "123E4567-E89B-12D3-A456-426614174000";
    const parsed = parsePublicReportSubmission({
      ...validReport,
      idempotencyKey,
      uploadTokens: [token],
    });
    expect(parsed).toMatchObject({
      orderType: "REPAIR",
      source: "CUSTOMER_QR",
      idempotencyKey: idempotencyKey.toLowerCase(),
      uploadTokens: [token],
    });
    expect(parsePublicReportSubmission({ ...validReport, idempotencyKey }).uploadTokens).toEqual([]);
    expect(() => publicReportSubmissionSchema.parse({ ...validReport })).toThrow();
    expect(() => publicReportSubmissionSchema.parse({ ...validReport, idempotencyKey: "not-a-uuid" })).toThrow();
    expect(() => publicReportSubmissionSchema.parse({
      ...validReport,
      idempotencyKey,
      uploadTokens: [token, token],
    })).toThrow();
    expect(() => publicReportSubmissionSchema.parse({
      ...validReport,
      idempotencyKey,
      uploadTokens: ["short"],
    })).toThrow();
    expect(() => publicReportSubmissionSchema.parse({
      ...validReport,
      idempotencyKey,
      orderType: "REPAIR",
    })).toThrow();
  });

  it("normalizes SN for exact matching and converts local visit time from UTC+8", () => {
    expect(normalizeSerialNoForMatch("  sn-AbC-001  ")).toBe("SN-ABC-001");
    expect(toExpectedVisitAtDate(null)).toBeNull();
    expect(toExpectedVisitAtDate("2026-12-24T09:30")?.toISOString()).toBe("2026-12-24T01:30:00.000Z");
    expect(toExpectedVisitAtDate("2026-12-24T09:30:45")?.toISOString()).toBe("2026-12-24T01:30:45.000Z");
  });

  it("generates work order numbers in the frozen external format", () => {
    const orderNo = generateWorkOrderNo(new Date("2026-12-23T17:30:00.000Z"));
    expect(orderNo).toMatch(/^WO-20261223-[A-Z0-9]{6}$/);
    expect(isValidWorkOrderNo(orderNo)).toBe(true);
  });
});

describe("universal report URL", () => {
  it("builds only the fixed public report path without query or identifiers", () => {
    expect(buildUniversalReportUrl("https://192.168.1.150")).toBe("https://192.168.1.150/report");
    expect(buildUniversalReportUrl("https://after-sales.example.com/base?storeId=1#top")).toBe(
      "https://after-sales.example.com/report",
    );
    expect(() => buildUniversalReportUrl("ftp://after-sales.example.com")).toThrow();
  });

  it("derives the origin from trusted proxy headers and falls back safely", () => {
    expect(resolvePublicOrigin(headers({
      "x-forwarded-host": "192.168.1.150",
      "x-forwarded-proto": "https",
      host: "app:3000",
    }))).toBe("https://192.168.1.150");
    expect(resolvePublicOrigin(headers({
      host: "localhost:3000",
    }))).toBe("http://localhost:3000");
    expect(resolvePublicOrigin(headers({
      "x-forwarded-host": "evil.example.com/path",
      host: "after-sales.example.com",
      "x-forwarded-proto": "https",
    }))).toBe("https://after-sales.example.com");
    expect(resolvePublicOrigin(headers({ host: "bad host" }))).toBe("http://localhost:3000");
  });

  it("produces a QR target containing no store, device or database identifiers", () => {
    const url = new URL(getUniversalReportUrl(headers({
      "x-forwarded-host": "after-sales.example.com",
      "x-forwarded-proto": "https",
    })));
    expect(url.pathname).toBe("/report");
    expect(url.search).toBe("");
    expect(url.hash).toBe("");
    expect(url.toString()).toBe("https://after-sales.example.com/report");
  });
});

describe("work order number validation", () => {
  it("accepts only the external work order number format", () => {
    expect(isValidWorkOrderNo("WO-20261223-ABC123")).toBe(true);
    expect(isValidWorkOrderNo("WO-20261223-abc123")).toBe(false);
    expect(isValidWorkOrderNo("WO-20261223-ABC12")).toBe(false);
    expect(isValidWorkOrderNo("WO-20261223-ABC123?storeId=1")).toBe(false);
    expect(isValidWorkOrderNo(null)).toBe(false);
    expect(isValidWorkOrderNo(["WO-20261223-ABC123"])).toBe(false);
  });
});
