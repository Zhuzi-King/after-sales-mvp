import { describe, expect, it } from "vitest";
import { withApiLogging } from "../../src/lib/api";
import { GET as liveHealth } from "../../src/app/api/health/live/route";

describe("API response and request logging", () => {
  it("returns the live health response and preserves a valid request ID", async () => {
    const response = await liveHealth(new Request("http://localhost/api/health/live", {
      headers: { "x-request-id": "test-request-1" },
    }), undefined);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toBe("test-request-1");
    expect(await response.json()).toEqual({ status: "ok", requestId: "test-request-1" });
  });

  it("does not expose internal error details", async () => {
    const handler = withApiLogging(async () => {
      throw new Error("sensitive-internal-value");
    });
    const response = await handler(new Request("http://localhost/api/test"), undefined);
    expect(response.status).toBe(500);
    expect(response.headers.get("x-request-id")).toBeTruthy();
    expect(await response.text()).not.toContain("sensitive-internal-value");
  });
});
