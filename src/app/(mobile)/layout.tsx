import type { ReactNode } from "react";
import { MobileShell } from "@/components/MobileShell";
import { ROLE_LABELS } from "@/modules/auth/navigation";
import { requireMobilePage } from "@/modules/auth/page-guards";
import { getUnreadNotificationCount } from "@/modules/notifications/notification-service";

export default async function MobileLayout({ children }: { children: ReactNode }) {
  const user = await requireMobilePage();
  const unreadCount = await getUnreadNotificationCount(user.id);
  return (
    <MobileShell
      user={{
        name: user.name,
        roleLabel: ROLE_LABELS[user.role],
        workerTypeLabel: user.workerType === "INTERNAL" ? "内部" : "外包",
      }}
      unreadCount={unreadCount}
    >
      {children}
    </MobileShell>
  );
}
