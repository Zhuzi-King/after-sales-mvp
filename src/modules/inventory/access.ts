import { ApiError } from "../../lib/api";
import { assertPermission, type PolicyUser } from "../auth/permissions";

export type InventoryView =
  | { kind: "MAIN_WAREHOUSE" }
  | { kind: "TOTAL" }
  | { kind: "PERSON"; technicianId: string };

export function assertInventoryReadAccess(user: PolicyUser, view: InventoryView) {
  assertPermission(user, "inventory:read");

  const allowed =
    user.role === "ADMIN" ||
    user.role === "WAREHOUSE" ||
    (user.role === "CUSTOMER_SERVICE" && view.kind !== "PERSON") ||
    (user.role === "TECHNICIAN" && view.kind === "PERSON" && view.technicianId === user.id);

  if (!allowed) {
    throw new ApiError(403, "INVENTORY_OUT_OF_SCOPE", "该库存数据不在你的数据范围内");
  }
}
