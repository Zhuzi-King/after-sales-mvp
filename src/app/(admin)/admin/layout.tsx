import type { ReactNode } from "react";
import { AdminShell } from "@/components/AdminShell";
import { ROLE_LABELS, getBackendNavigation } from "@/modules/auth/navigation";
import { requireBackendPage } from "@/modules/auth/page-guards";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const user = await requireBackendPage();
  return (
    <AdminShell
      user={{ name: user.name, roleLabel: ROLE_LABELS[user.role] }}
      groups={getBackendNavigation(user.role)}
    >
      {children}
    </AdminShell>
  );
}
