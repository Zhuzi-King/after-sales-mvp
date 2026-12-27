import { NotificationCenter } from "@/components/NotificationCenter";
import { requireMobilePage } from "@/modules/auth/page-guards";
import { listNotifications } from "@/modules/notifications/notification-service";
import { notificationListQuerySchema } from "@/modules/notifications/notifications";

type NotificationsPageProps = {
  searchParams: Promise<{ unreadOnly?: string | string[]; page?: string | string[] }>;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function MobileNotificationsPage({ searchParams }: NotificationsPageProps) {
  const user = await requireMobilePage();
  const params = await searchParams;
  const parsed = notificationListQuerySchema.safeParse({
    unreadOnly: firstParam(params.unreadOnly),
    page: firstParam(params.page),
  });
  const query = parsed.success ? parsed.data : { unreadOnly: false, page: 1, pageSize: 20 };
  const result = await listNotifications(user, query);

  return (
    <div className="tech-create-stack">
      <section className="tech-create-card">
        <span className="eyebrow">移动端 · 站内通知</span>
        <h1>通知中心</h1>
        <p className="manual-form-note">通知与工单状态事务同步写入；仅显示当前账号收到的通知，可逐条或全部标为已读。</p>
      </section>
      <NotificationCenter
        result={result}
        unreadOnly={query.unreadOnly}
        basePath="/m/notifications"
        workOrderBasePath="/m/work-orders"
      />
    </div>
  );
}
