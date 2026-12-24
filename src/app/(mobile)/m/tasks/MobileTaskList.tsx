import Link from "next/link";
import {
  WORK_ORDER_PRIORITY_LABELS,
  WORK_ORDER_STATUS_LABELS,
  type WorkOrderStatus,
} from "@/modules/work-orders/constants";
import { WORK_ORDER_TYPE_LABELS } from "@/modules/work-orders/manual-create";
import {
  MOBILE_TASK_VIEWS,
  getMobileTaskView,
  type MobileTaskBoard,
  type MobileTaskItem,
  type MobileTaskViewKey,
} from "@/modules/work-orders/mobile-tasks";

function formatDateTime(value: string | null) {
  if (!value) return "未填写";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function countForView(board: MobileTaskBoard, view: MobileTaskViewKey) {
  const { counts } = board;
  if (view === "all") return counts.active;
  return counts[view];
}

function statusText(status: WorkOrderStatus) {
  return WORK_ORDER_STATUS_LABELS[status] ?? status;
}

function TaskCard({ task }: { task: MobileTaskItem }) {
  return (
    <article
      className={`mobile-task-card${task.isReadOnly ? " mobile-task-card-readonly" : ""}`}
      data-testid={`mobile-task-${task.id}`}
    >
      <div className="mobile-task-head">
        <Link href={`/m/work-orders/${task.id}`} className="mobile-task-no">{task.orderNo}</Link>
        <span className={`status-tag repair-status-${task.status.toLowerCase()}`}>
          {statusText(task.status)}
        </span>
      </div>
      <div className="mobile-task-tags">
        <span className="repair-photo-count">{WORK_ORDER_TYPE_LABELS[task.orderType]}</span>
        <span className="repair-photo-count">优先级：{WORK_ORDER_PRIORITY_LABELS[task.priority]}</span>
        {task.isRejected ? <span className="repair-photo-count">验收驳回</span> : null}
        {task.isReadOnly ? <span className="repair-photo-count">只读</span> : null}
      </div>
      <p className="mobile-task-description">{task.faultDescription}</p>
      <dl className="mobile-task-meta">
        <div><dt>门店</dt><dd>{task.storeNameInput}</dd></div>
        <div><dt>地址</dt><dd>{task.serviceAddress}</dd></div>
        <div><dt>设备 SN</dt><dd>{task.serialNoSnapshot}</dd></div>
        <div><dt>期望上门</dt><dd>{formatDateTime(task.expectedVisitAt)}</dd></div>
        {task.isRejected ? (
          <div className="mobile-task-reject">
            <dt>验收驳回原因</dt>
            <dd>{task.rejectReason ?? "未填写"}</dd>
          </div>
        ) : null}
      </dl>
      <div className="mobile-task-foot">
        <span>
          {task.access === "CURRENT_ASSIGNEE"
            ? (task.isReadOnly ? "当前负责人 · 已结束只读" : "当前负责人")
            : `曾负责 · 只读${task.assigneeName ? `（现负责人：${task.assigneeName}）` : ""}`}
        </span>
        <Link className="tech-back-link" href={`/m/work-orders/${task.id}`}>查看详情</Link>
      </div>
    </article>
  );
}

function TaskList({
  title,
  hint,
  tasks,
  emptyText,
}: {
  title: string;
  hint: string;
  tasks: MobileTaskItem[];
  emptyText: string;
}) {
  return (
    <section className="mobile-task-section">
      <div className="mobile-task-section-head">
        <h2>{title}</h2>
        <span>{tasks.length} 单</span>
      </div>
      <p className="manual-form-note">{hint}</p>
      {tasks.length === 0 ? (
        <p className="repair-empty-hint">{emptyText}</p>
      ) : (
        <div className="mobile-task-list">
          {tasks.map((task) => (
            <TaskCard key={task.id} task={task} />
          ))}
        </div>
      )}
    </section>
  );
}

export function MobileTaskList({ board }: { board: MobileTaskBoard }) {
  const viewConfig = getMobileTaskView(board.view);

  return (
    <div className="tech-create-stack" data-testid="mobile-task-board" data-view={board.view}>
      <section className="tech-create-card">
        <span className="eyebrow">移动端 · 我的任务</span>
        <h1>{viewConfig.label}</h1>
        <p className="manual-form-note">{viewConfig.description}</p>
        <nav className="mobile-task-tabs" aria-label="任务视图">
          {MOBILE_TASK_VIEWS.map((view) => (
            <Link
              key={view.key}
              href={view.href}
              className={view.key === board.view ? "mobile-task-tab-active" : undefined}
              data-testid={`mobile-task-tab-${view.key}`}
            >
              {view.label} <span>{countForView(board, view.key)}</span>
            </Link>
          ))}
        </nav>
      </section>

      {board.view === "all" ? (
        <>
          <TaskList
            title="当前任务"
            hint="当前负责人为你的待处理工单，包含待接单、待上门、服务中和待验收。"
            tasks={board.currentTasks}
            emptyText="当前没有待处理任务"
          />
          <TaskList
            title="历史与只读任务"
            hint="已完成、已取消或改派后曾负责的工单，仅可查看详情，不能继续操作。"
            tasks={board.historyTasks}
            emptyText="暂无历史或只读任务"
          />
        </>
      ) : (
        <TaskList
          title={viewConfig.label}
          hint={viewConfig.description}
          tasks={board.currentTasks}
          emptyText={`当前没有${viewConfig.label}任务`}
        />
      )}
    </div>
  );
}
