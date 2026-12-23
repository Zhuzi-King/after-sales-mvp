import type { ReactNode } from "react";
import { MobileShell } from "@/components/MobileShell";
import { ROLE_LABELS } from "@/modules/auth/navigation";
import { requireMobilePage } from "@/modules/auth/page-guards";

export default async function MobileLayout({ children }: { children: ReactNode }) {
  const user = await requireMobilePage();
  return (
    <MobileShell
      user={{
        name: user.name,
        roleLabel: ROLE_LABELS[user.role],
        workerTypeLabel: user.workerType === "INTERNAL" ? "内部" : "外包",
      }}
    >
      {children}
    </MobileShell>
  );
}
