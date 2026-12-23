import { requireCurrentUser } from "./current-user";
import { assertPermission, type Permission } from "./permissions";

export async function requireUserPermission(permission: Permission) {
  const user = await requireCurrentUser();
  assertPermission(user, permission);
  return user;
}

export function requireAdmin() {
  return requireUserPermission("users:manage");
}
