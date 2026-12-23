# 阶段 3 验收报告（T3.1）

- 日期：2026-12-23
- 阶段：阶段 3（完整工单与移动服务闭环）— 当前仅完成 T3.1
- 实现提交：`e01fa33 feat: add work order list filtering and pagination`
- 状态：T3.1 实现、隔离环境验证和主测试环境部署复核完成；T3.2–T3.10 尚未开始
- 说明：本次未修改冻结的需求基线、技术架构、`development-task-breakdown.md` 任务记录和 `project-handoff-deepseek.md` 交接文档

## 1. 任务范围与实现摘要

T3.1 冻结要求：实现工单列表、类型/状态/来源/负责人/SN/日期筛选和分页；查询沿用角色数据范围；常用字段有索引；导出权限不扩大。

实现内容：

- 新增工单列表查询模型与类型定义：`src/modules/work-orders/list.ts`。
- 新增工单列表服务：`src/modules/work-orders/list-service.ts`：
  - 支持 `orderType`、`status`、`source`、`assigneeId`、`priority`、`storeId`、`serialNo`、`orderNo`、`dateFrom`、`dateTo` 筛选。
  - 服务端分页：默认 `page=1`、`pageSize=20`，最大 `pageSize=100`。
  - 日期筛选按创建时间 `createdAt` 和 `Asia/Shanghai` 自然日边界处理（包含开始日、不包含结束日次日零点）。
  - SN 筛选支持快照与档案 SN 的不区分大小写部分匹配；工单编号筛选不区分大小写。
  - 角色数据范围：管理员和客服查询全部工单；维修员仅查询当前指派给自己或历史指派事件中曾指派给自己的工单，传入其他负责人筛选不能扩大范围；库管访问完整列表返回 403。
- 扩展 `src/app/api/v1/work-orders/route.ts`：新增 `GET /api/v1/work-orders`，使用 `work-orders:read` 权限；原有 `POST` 行为不变。
- 新增迁移 `prisma/migrations/20261223050000_work_order_list_indexes/migration.sql`，补充列表筛选和历史指派查询索引：
  - `work_orders_order_type_created_at_idx`
  - `work_orders_source_created_at_idx`
  - `work_orders_assignee_id_created_at_idx`
  - `work_orders_store_id_created_at_idx`
  - `work_orders_priority_created_at_idx`
  - `work_order_events_to_assignee_id_work_order_id_idx`
- 新增后台工单列表页：`src/app/(admin)/admin/work-orders/page.tsx` 和 `WorkOrdersClient.tsx`：
  - 筛选字段：工单类型、状态、来源、负责人、优先级、所属门店、设备 SN、工单编号、创建开始日期、创建结束日期。
  - 列表展示工单编号、类型、状态、来源、优先级、SN/档案编号、客户/门店、负责人、创建人、创建时间、期望上门时间。
  - 提供“查询”“重置”和上一页/下一页分页。
  - 页面没有导出按钮，未新增导出 API，也未扩大任何导出权限；CSV 导出仍属于后续任务范围。
- 导航更新：`/admin/work-orders` 的 `plannedTask` 从 `T3.1` 改为 `null`，列表页面可从工作台正常进入。

## 2. 隔离环境验收结果

验收环境（隔离）：独立临时库 `after_sales_t31_test`、独立临时桶 `after-sales-t31-test`、独立临时应用容器 `after-sales-t31-ui`（HTTP 端口 `3111`），使用临时占位密码和临时测试数据，不接触主测试库。

### 2.1 数据与页面操作

临时数据通过真实 API 创建：1 个客户、1 家门店、1 台设备（SN `T31-UI-SN-A1`），管理员手工创建 21 张工单，维修员自助创建 1 张工单，覆盖维修/巡检/安装三类工单及低/普通/高/紧急优先级。

浏览器结果：

- 访问 `/admin/work-orders`：标题“工单列表”，筛选栏 10 个筛选字段齐全，无“导出”入口。
- 初始分页：共 22 条、第 1 / 2 页、当前页 20 行；翻到第 2 页显示 2 行。
- 组合筛选：`orderType=INSPECTION`、`status=PENDING_DISPATCH`、`source=SERVICE_MANUAL`、`priority=NORMAL` 返回 2 条巡检待分派普通工单。
- 工单编号筛选：输入小写 `ynhpsk` 返回 1 条维修员自助安装工单 `WO-20261223-YNHPSK`。
- SN + 日期筛选：`serialNo=t31-ui-sn-a1`、`dateFrom=2026-12-24`、`dateTo=2026-12-24` 返回 0 条，并显示“暂无符合条件的工单”。
- 重置后恢复共 22 条、第 1 / 2 页。

### 2.2 API 与角色范围验证

| 身份 | 请求 | 结果 |
|---|---|---|
| 匿名 | `GET /api/v1/work-orders` | 401 |
| 管理员 | `GET /api/v1/work-orders?page=1&pageSize=20` | 200，`total=22`、`pageSize=20`、当前页 20 条 |
| 客服 | `GET /api/v1/work-orders?status=PENDING_ACCEPT` | 200，`total=1` |
| 维修员 | `GET /api/v1/work-orders` | 200，`total=1`，仅本人工单 `WO-20261223-YNHPSK` |
| 维修员 | `GET /api/v1/work-orders?assigneeId=<其他用户ID>` | 200，`total=0`（不能通过筛选扩大范围） |
| 维修员 | `GET /api/v1/customers` | 403 |
| 维修员 | `GET /admin/work-orders` | 307 重定向 `/m` |
| 库管 | `GET /api/v1/work-orders` | 403 |
| 库管 | `POST /api/v1/work-orders` | 403 |
| 库管 | `GET /admin/work-orders` | 307 重定向 `/admin` |
| 客服 | `GET /admin/work-orders` | 200 |

## 3. 自动化门禁与测试结果

本地环境（Node 24.24.0 / pnpm 12.26.0）：

- `pnpm prisma:generate`、`pnpm prisma:validate`：通过，Schema 有效。
- `pnpm lint`：通过。
- `pnpm typecheck`：通过。
- `pnpm test:unit`：21 个测试文件、120 项测试全部通过。
  - 新增 `tests/unit/work-order-list.test.ts`：8 项，覆盖分页默认值、空白过滤、枚举/UUID/日期校验、日期边界、角色范围、筛选组合和库管拒绝。
  - 更新 `tests/unit/navigation.test.ts`：校验工单列表导航 `plannedTask` 为 `null`。
- `pnpm build`：Next.js 16.5.3 生产构建通过，路由清单包含 `/admin/work-orders` 和 `/api/v1/work-orders`。

远程隔离环境：

- 干净临时库 `after_sales_t31_test` 应用迁移 9 个，包含新增索引迁移 `20261223050000_work_order_list_indexes`。
- 全量集成测试串行执行：15 个测试文件、75/75 项全部通过。
  - 新增 `tests/integration/work-order-list.test.ts`：4 项，覆盖分页、全部筛选、角色范围、历史指派可见、库管拒绝和索引存在性。
  - 原有 14 个集成测试文件 71 项全部通过。

## 4. 主测试环境部署复核

部署提交：`e01fa33` 已推送 `origin/main` 并部署到主测试环境。

复核结果：

- `app`、`https`、`postgres`、`localstack` 容器运行正常，`app` healthy。
- `migrate`、`storage_init` 退出码均为 0。
- 主测试库迁移数：`9`；6 个新增列表/历史指派索引全部存在。
- 主测试库业务数据保持干净：`work_orders=0`、`customers=0`、`stores=0`、`devices=0`。
- 未登录 `GET /api/v1/work-orders` 返回 401，`GET /api/v1/work-orders/pending` 返回 401；未登录访问 `/admin/work-orders` 307 重定向 `/login`。
- 构建产物包含 `/api/v1/work-orders` API 路由及 `/admin/work-orders` 页面。
- 隔离验收使用的容器、镜像、临时库、临时桶、源码目录、脚本和日志已清理；主测试环境未遗留 T3.1 临时文件。

## 5. 已知限制与后续项

1. **阶段进度：** 本报告仅记录阶段 3 的 T3.1；T3.2（工单详情）至 T3.10（阶段 3 端到端回归）尚未开始。
2. **导出范围：** T3.1 未实现导出功能，页面无导出入口、API 无导出端点，当前权限保持不变；后续统计/导出任务（T3.9 等）需继续沿用现有数据范围。
3. **测试环境模拟限制：** 沿用既有 LocalStack 4.14.0 不执行 S3 匿名拒绝的已知限制；不影响 T3.1 工单列表查询与角色范围验收。
4. **冻结文档：** 本报告未改动需求基线、技术架构、任务记录和交接文档；T3.1 验收结果记录在新增的 `stage-3-acceptance-report.md` 中。
