import { describe, expect, it } from "vitest";
import { notificationListQuerySchema } from "../../src/modules/notifications/notifications";

describe("notification list query validation", () => {
  it("applies defaults and parses filters", () => {
    expect(notificationListQuerySchema.parse({})).toEqual({
      unreadOnly: false,
      page: 1,
      pageSize: 20,
    });
    expect(notificationListQuerySchema.parse({
      unreadOnly: "",
      page: "1",
      pageSize: "50",
    })).toEqual({
      unreadOnly: false,
      page: 1,
      pageSize: 50,
    });
    expect(notificationListQuerySchema.parse({
      unreadOnly: " true ",
      page: "2",
      pageSize: "100",
    })).toEqual({
      unreadOnly: true,
      page: 2,
      pageSize: 100,
    });
    expect(notificationListQuerySchema.parse({ unreadOnly: "false" }).unreadOnly).toBe(false);
    expect(notificationListQuerySchema.parse({ unreadOnly: true }).unreadOnly).toBe(true);
    expect(notificationListQuerySchema.parse({ unreadOnly: false }).unreadOnly).toBe(false);
  });

  it("rejects invalid unread flags and pagination", () => {
    expect(() => notificationListQuerySchema.parse({ unreadOnly: "yes" })).toThrow();
    expect(() => notificationListQuerySchema.parse({ unreadOnly: 1 })).toThrow();
    expect(() => notificationListQuerySchema.parse({ page: "0" })).toThrow();
    expect(() => notificationListQuerySchema.parse({ page: "1.5" })).toThrow();
    expect(() => notificationListQuerySchema.parse({ pageSize: "0" })).toThrow();
    expect(() => notificationListQuerySchema.parse({ pageSize: "101" })).toThrow();
  });
});
