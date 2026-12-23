import { redirect } from "next/navigation";
import { getCurrentUser } from "./current-user";
import { hasPermission, type Permission } from "./permissions";

export async function requireBackendPage(permission?: Permission) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role === "TECHNICIAN") redirect("/m");
  if (permission && !hasPermission(user.role, permission)) redirect("/admin");
  return user;
}

export async function requireMobilePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "TECHNICIAN") redirect("/admin");
  return user;
}
