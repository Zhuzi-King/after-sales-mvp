import { describe, expect, it } from "vitest";
import { withApiLogging } from "../../src/lib/api";
import { assertPermission } from "../../src/modules/auth/permissions";
import { assertWorkOrderOperation } from "../../src/modules/work-orders/access";

async function invoke(action: () => void) {
  const handler = withApiLogging(async () => {
    action();
    return Response.json({ ok: true });
  });
  return handler(new Request("http://localhost/api/test", {
    headers: { "x-request-id": "policy-test-request" },
  }), undefined);
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("x-request-id")).toBe("policy-test-request");
  expect(await response.json()).toEqual({
    error: {
      code,
      message: expect.any(String),
      requestId: "policy-test-request",
    },
  });
}

describe("authorization API errors", () => {
  it("returns 403 FORBIDDEN for a role without permission", async () => {
    const response = await invoke(() => assertPermission(
      { id: "technician-1", role: "TECHNICIAN" },
      "users:manage",
    ));
    await expectError(response, 403, "FORBIDDEN");
  });

  it("returns 403 WORK_ORDER_OUT_OF_SCOPE for another technician's record", async () => {
    const response = await invoke(() => assertWorkOrderOperation(
      { id: "technician-1", role: "TECHNICIAN" },
      { assigneeId: "technician-2", status: "PENDING_ACCEPT" },
      ["PENDING_ACCEPT"],
    ));
    await expectError(response, 403, "WORK_ORDER_OUT_OF_SCOPE");
  });

  it("returns 403 WORK_ORDER_READ_ONLY after reassignment", async () => {
    const response = await invoke(() => assertWorkOrderOperation(
      { id: "technician-1", role: "TECHNICIAN" },
      {
        assigneeId: "technician-2",
        previousAssigneeIds: ["technician-1"],
        status: "PENDING_ACCEPT",
      },
      ["PENDING_ACCEPT"],
    ));
    await expectError(response, 403, "WORK_ORDER_READ_ONLY");
  });

  it("returns 409 INVALID_WORK_ORDER_STATE for an illegal transition", async () => {
    const response = await invoke(() => assertWorkOrderOperation(
      { id: "technician-1", role: "TECHNICIAN" },
      { assigneeId: "technician-1", status: "COMPLETED" },
      ["PENDING_ACCEPT"],
    ));
    await expectError(response, 409, "INVALID_WORK_ORDER_STATE");
  });
});
