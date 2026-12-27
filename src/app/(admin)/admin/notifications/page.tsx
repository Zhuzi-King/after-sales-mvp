import { NotificationCenter } from "@/components/NotificationCenter";
import { requireBackendPage } from "@/modules/auth/page-guards";
import { listNotifications } from "@/modules/notifications/notification-service";
import { notificationListQuerySchema } from "@/modules/notifications/notifications";

type NotificationsPageProps = {
  searchParams: Promise<{ unreadOnly?: string | string[]; page?: string | string[] }>;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function NotificationsPage({ searchParams }: NotificationsPageProps) {
  const user = await requireBackendPage();
  const params = await searchParams;
  const parsed = notificationListQuerySchema.safeParse({
    unreadOnly: firstParam(params.unreadOnly),
    page: firstParam(params.page),
  });
  const query = parsed.success ? parsed.data : { unreadOnly: false, page: 1, pageSize: 20 };
  const result = await listNotifications(user, query);

  return (
    <div className="content-stack">
      <section className="page-heading">
        <span className="eyebrow">站内通知</span>
        <h1>通知中心</h1>
        <p>通知与工单业务事务同步写入；仅显示当前账号收到的通知，可逐条或全部标为已读。</p>
      </section>
      <NotificationCenter
        result={result}
        unreadOnly={query.unreadOnly}
        basePath="/admin/notifications"
        workOrderBasePath="/admin/work-orders"
      />
    </div>
  );
}
