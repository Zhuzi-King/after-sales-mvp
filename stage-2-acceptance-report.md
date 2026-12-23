# 阶段 2 验收报告（T2.12）

- 日期：2026-12-23
- 基线提交：`93df447 feat: unify work order idempotency and duplicate hints across all entry points`
- 部署提交：`6a4adc0 docs: add stage 2 acceptance report`（已推送 `origin/main` 并部署到主测试环境）
- 范围：T2.1–T2.12（阶段 2 客户设备与三类创建入口）
- 状态：实现与端到端验收完成；隔离临时环境与主测试环境均验证通过，主测试环境验收数据已清理
- 说明：本次未修改冻结的需求基线、技术架构、`development-task-breakdown.md` 任务记录和 `project-handoff-deepseek.md` 交接文档

## 1. 阶段 2 范围与实现摘要

阶段 2 已完成的基础能力：

- 客户与门店基础档案维护及建单查询（T2.1）。
- 设备档案、规范化 SN 唯一约束、保修信息和启停用（T2.2）。
- 公司通用二维码、公开维修表单及提交成功页（T2.3）。
- 公开附件上传、图片真实类型校验、数量/大小限制和私有暂存（T2.4）。
- 匿名建单、SN 精确匹配、未匹配暂存和建单全局幂等键（T2.5）。
- 客服待确认列表、资料快照、SN 状态与疑似重复提示（T2.6）。
- 客服确认、资料补齐、关联设备和作废（T2.7）。
- 客服/管理员手工创建维修、巡检、安装三类工单（T2.8）。
- 维修员按 SN 查询最小设备摘要（T2.9）。
- 维修员移动自助建单并自动指派本人（T2.10）。
- 三入口统一幂等、疑似重复提示和角色提示（T2.11）。

当前数据库仍为 8 个迁移，最新迁移为 `20261223040000_work_orders_and_events`；T2.6–T2.12 未新增迁移。

## 2. 隔离临时环境三入口端到端验收

验收环境（隔离）：独立临时库 `after_sales_t212_test`、独立临时桶、独立临时应用容器（HTTP 端口 `3109`），使用临时种子客户/门店/设备/账号，不接触主测试库数据。临时账号使用临时占位密码，不记录在仓库或文档中。

### 2.1 客户匿名扫码报修流程

浏览器操作结果：

- 匿名访问 `/report`，页面类型固定为“维修工单”，无可提交其他工单类型的入口。
- 使用匹配 SN `T212-UI-SN-A1` 提交报修：成功页仅显示报修编号 `WO-20261223-Z5CQ5X`，未泄露其他工单或内部信息。
- 使用未匹配 SN `T212-UI-UNMATCHED` 提交报修：成功页仅显示报修编号 `WO-20261223-GP0KAF`，同样不泄露其他工单信息。
- 两次公开提交均未创建或修改客户、门店、设备主数据。

临时库核对：

| 工单号 | 来源 | 类型 | 状态 | device_id | SN 快照 | 备注 |
|---|---|---|---|---|---|---|
| `WO-20261223-Z5CQ5X` | `CUSTOMER_QR` | `REPAIR` | `PENDING_CONFIRM` → `PENDING_DISPATCH` | 已关联匹配设备 | `T212-UI-SN-A1` | 创建人类型 `CUSTOMER`，客户自助 |
| `WO-20261223-GP0KAF` | `CUSTOMER_QR` | `REPAIR` | `PENDING_CONFIRM` | 为空 | `T212-UI-UNMATCHED` | 未匹配暂存，未写主数据 |

### 2.2 客服待确认与确认流程

浏览器操作结果：

- 使用客服账号 `test-service` 登录后进入 `/admin` 工作台，并成功访问 `/admin/repairs/pending`。
- 待确认列表显示两条扫码报修的客户资料快照、SN 匹配状态与疑似重复区域：
  - `WO-20261223-GP0KAF` 显示“未匹配设备档案”，设备档案为空，不泄露未知设备信息。
  - `WO-20261223-Z5CQ5X` 显示“已匹配启用设备”，展示设备档案字段并提示客户填写资料与档案一致。
- 对匹配单 `WO-20261223-Z5CQ5X` 补齐服务类型“保内”、处理方式“现场处理”后点击“确认进入待分派”，页面提示：`工单 WO-20261223-Z5CQ5X 已确认，进入待分派`。

临时库核对：

- `WO-20261223-Z5CQ5X` 状态变为 `PENDING_DISPATCH`，`service_type=IN_WARRANTY`、`handling_method=ONSITE`，`version=2`。
- 事件链完整：`CUSTOMER_SUBMIT`（`PENDING_CONFIRM`）→ `SERVICE_UPDATE_INFO`（更新资料：服务类型、处理方式）→ `SERVICE_CONFIRM`（`PENDING_CONFIRM` → `PENDING_DISPATCH`，操作人快照为测试客服）。
- 未匹配单 `WO-20261223-GP0KAF` 保持 `PENDING_CONFIRM`，未被自动确认或合并。

### 2.3 客服/管理员手工建单流程

浏览器操作结果：

- 使用管理员账号 `test-admin` 登录后访问 `/admin/work-orders/new`，客户/门店/设备级联选择正常工作，选择设备后自动预填联系人、电话、门店名称和服务地址。
- 创建维修工单 `WO-20261223-CGYJA8`：类型 `REPAIR`、服务类型“保内”、处理方式“现场处理”、约定费用 `120.00`、故障描述已填写，页面提示“已创建维修工单 WO-20261223-CGYJA8，状态：待分派”。
- 创建结果摘要显示设备 SN/产品系列/型号快照和费用 `¥120.00`。
- 疑似重复提示展示 `1` 张同 SN 或同设备的未完成工单：`WO-20261223-Z5CQ5X`（`待分派`、`扫码报修`、同 SN、同设备）。
- 页面提供清空表单操作，可继续创建；未出现客户运营扩展、候选匹配或新客户内联入库入口。

临时库核对：

- `WO-20261223-CGYJA8`：`source=SERVICE_MANUAL`、`order_type=REPAIR`、`status=PENDING_DISPATCH`、`service_type=IN_WARRANTY`、`handling_method=ONSITE`、`fee_amount=120.00`、`creator_type=USER`、`creator_name_snapshot=测试管理员`、`created_by` 为管理员账号，`version=0`。
- 事件：`SERVICE_CREATE_MANUAL`（`PENDING_DISPATCH`，操作人快照为测试管理员）。

### 2.4 维修员移动自助建单流程

浏览器操作结果：

- 使用内部维修账号 `test-tech-internal` 登录后进入 `/m`，工作台显示“自助建单 可使用”，进入 `/m/work-orders/new`。
- 未匹配 SN 前“创建并指派本人”按钮禁用；输入 `T212-UI-SN-A1` 后点击“查询设备”，页面显示已匹配最小摘要：
  - 设备 SN、客户名称、门店名称、地址、产品系列、型号；不显示设备编号、品牌、保修信息、客户联系人/内部备注、其他工单。
- 自动预填联系人、联系电话、门店名称、服务地址。
- 选择安装工单后服务类型字段不适用，处理方式默认现场处理；填写安装说明后创建工单 `WO-20261223-O39CHT`。
- 成功摘要显示：类型“安装工单”、状态“待接单”、创建方式“维修员自助建单”、负责人“本人（自动）”、派单人“本人（自动）”、服务类型“不适用”、处理方式“现场处理”。
- 疑似重复提示展示 `2` 张同 SN 或同设备的未完成工单：`WO-20261223-CGYJA8`（客服手工建单，待分派）和 `WO-20261223-Z5CQ5X`（扫码报修，待分派）；未自动合并或删除任何一单。

临时库核对：

- `WO-20261223-O39CHT`：`source=TECHNICIAN_MANUAL`、`order_type=INSTALLATION`、`status=PENDING_ACCEPT`、`service_type` 为空、`handling_method=ONSITE`、`fee_amount` 为空、`creator_type=USER`、`creator_name_snapshot=内部维修测试员`。
- `created_by`、`assignee_id`、`dispatched_by` 均为该维修员账号；`device_id` 关联匹配设备。
- 事件：`TECHNICIAN_CREATE_SELF_ASSIGNED`（`PENDING_ACCEPT`，负责人为内部维修测试员，原因“本人（自动）”）。

### 2.5 验收后临时库总核对

- `customers=1`、`stores=1`、`devices=1`、`work_orders=4`、`work_order_events=6`。
- 4 张工单分别覆盖三种来源（`CUSTOMER_QR`、`SERVICE_MANUAL`、`TECHNICIAN_MANUAL`）和三类工单（维修、安装；巡检由单元/集成测试覆盖，见第 5 节）；数据关系、负责人、事件与页面结果一致。
- 未匹配匿名报修未写入设备档案；所有验收操作未改动主数据数量。

## 3. 主测试环境验收（部署后）

验收环境：主测试环境已部署提交 `6a4adc0`。使用主测试库 `after_sales_test`、主存储桶 `after-sales-test` 和 `https://192.168.1.150` 主应用。由于应用内浏览器不信任自签名证书，匿名扫码入口使用主应用 HTTP 端口 `http://192.168.1.150:3000` 浏览器操作；登录态流程使用带服务器证书校验（`--cacert /home/ccl/after-sales-test/certs/server.crt`）的 HTTPS 请求完成。种子账号密码从测试服务器受限文件读取，不在仓库、文档或输出中记录。

### 3.1 验收前基线与临时主数据

验收前主测试库状态：`users=5`（`test-admin`、`test-service`、`test-warehouse`、`test-tech-internal`、`test-tech-outsourced` 均为 `ACTIVE`）、`customers=0`、`stores=0`、`devices=0`、`work_orders=0`、`work_order_events=0`、`attachments=0`、`audit_logs=109`。

通过管理员真实 API 临时创建验收主数据：

| 类型 | 编号 | 名称 / SN | 结果 |
|---|---|---|---|
| 客户 | `T212M-CUST` | `T212主环境验收客户` | 201 创建 |
| 门店 | `T212M-STORE` | `T212主环境验收门店` | 201 创建 |
| 设备 | `T212M-DEV` | `T212-MAIN-SN-A1` | 201 创建，`ACTIVE` |

### 3.2 三入口端到端结果

| 工单号 | 来源 | 类型 | 状态 | device_id | SN 快照 | 关键结果 |
|---|---|---|---|---|---|---|
| `WO-20261223-CEYS5S` | `CUSTOMER_QR` | `REPAIR` | `PENDING_CONFIRM` → `PENDING_DISPATCH` | 已关联匹配设备 | `T212-MAIN-SN-A1` | 客服补齐 `IN_WARRANTY` / `ONSITE` 并确认；`version=2` |
| `WO-20261223-RT3J2Z` | `CUSTOMER_QR` | `REPAIR` | `PENDING_CONFIRM` | 为空 | `T212-MAIN-UNMATCHED` | 未匹配暂存，未自动写主数据 |
| `WO-20261223-82BQZW` | `SERVICE_MANUAL` | `REPAIR` | `PENDING_DISPATCH` | 已关联匹配设备 | `T212-MAIN-SN-A1` | 管理员创建，`fee_amount=120.00`，疑似重复 1 张；同键重试返回同一工单 |
| `WO-20261223-MTYQLN` | `TECHNICIAN_MANUAL` | `INSTALLATION` | `PENDING_ACCEPT` | 已关联匹配设备 | `T212-MAIN-SN-A1` | 维修员自助创建，创建/负责人/派单人均为本人，疑似重复 2 张；同键重试同一工单 |

流程与校验结果：

- 匿名扫码：浏览器访问 `/report`，匹配 SN 提交成功页仅显示 `WO-20261223-CEYS5S`，未匹配 SN 提交成功页仅显示 `WO-20261223-RT3J2Z`，均未泄露其他工单或内部信息。
- 客服待确认：`test-service` 待确认列表返回 2 条；匹配单显示关联设备，未匹配单 `deviceId=null`。补齐后确认匹配单进入 `PENDING_DISPATCH`。
- 客服资料更新与确认事件链：`WO-20261223-CEYS5S` 写入 `CUSTOMER_SUBMIT` → `SERVICE_UPDATE_INFO`（更新资料：服务类型、处理方式）→ `SERVICE_CONFIRM`（操作人快照为测试客服）。
- 管理员手工建单：`test-admin` 创建维修工单 `WO-20261223-82BQZW`，状态 `PENDING_DISPATCH`，疑似重复关联 1 张未完成工单；同幂等键重试返回同一工单，未新增记录。
- 维修员最小摘要：`test-tech-internal` 调用 SN 查询返回 11 个字段：`customerId`、`customerName`、`deviceId`、`model`、`productSeries`、`serialNo`、`storeAddress`、`storeContactName`、`storeContactPhone`、`storeId`、`storeName`；不含设备编号、品牌、保修、客户联系人/内部备注或其他工单。
- 维修员自助建单：创建 `WO-20261223-MTYQLN`（`INSTALLATION`、`PENDING_ACCEPT`），`service_type` 为空、`handling_method=ONSITE`、`fee_amount` 为空，`created_by`、`assignee_id`、`dispatched_by` 均为内部维修测试员；写入事件 `TECHNICIAN_CREATE_SELF_ASSIGNED`（原因“本人（自动）”），疑似重复关联 2 张未完成工单。
- 跨入口幂等冲突：维修员复用管理员手工建单的幂等键返回 409 `IDEMPOTENCY_KEY_CONFLICT`。

### 3.3 越权与页面访问检查（主测试环境）

- 维修员：`GET /api/v1/customers`、`GET /api/v1/devices`、`GET /api/v1/work-orders/pending` 均 403；`/admin/repairs/pending` 307 重定向 `/m`。
- 库管：`POST /api/v1/work-orders`、`GET /api/v1/customers`、`GET /api/v1/devices`、`GET /api/v1/work-orders/pending`、`GET /api/v1/devices/sn-lookup` 均 403；`/admin/repairs/pending`、`/m/work-orders/new` 均 307 重定向 `/admin`。
- 匿名：`GET /api/v1/customers`、`POST /api/v1/work-orders` 均 401；`/admin/repairs/pending` 307 重定向 `/login`。
- 已登录页面返回 200：客服 `/admin/repairs/pending`、管理员 `/admin/work-orders/new`、维修员 `/m/work-orders/new` 与 `/m`。

### 3.4 数据库核对与清理（主测试环境）

- 清理前主测试库核对：`users=5`、`customers=1`、`stores=1`、`devices=1`、`work_orders=4`、`work_order_events=6`、`attachments=0`；4 张工单的来源、类型、状态、服务类型、处理方式、费用、负责人、幂等键和事件字段均与流程结果一致。
- 按用户确认清理验收数据：删除 6 条事件、4 张工单、3 条临时客户/门店/设备创建审计、1 台设备、1 家门店、1 个客户；同时删除临时验收脚本、Cookie 和输出文件。
- 清理后主测试库恢复：`users=5`、`customers=0`、`stores=0`、`devices=0`、`work_orders=0`、`events=0`、`audit_logs=109`、`attachments=0`；无 `t212-main` 临时文件残留；HTTPS `/api/health/ready` 返回 `{"status":"ok","checks":{"database":"up"}}`。

## 4. 角色越权与范围检查（隔离环境）

### 4.1 API 越权验证（真实临时环境）

| 访问身份 | `GET /api/v1/customers` | `GET /api/v1/devices` | `GET /api/v1/work-orders/pending` | `GET /api/v1/devices/sn-lookup` | `POST /api/v1/work-orders` |
|---|---|---|---|---|---|
| 匿名 | 401 `UNAUTHENTICATED` | 401 | 401 | 401 | 401 |
| 维修员 | 403 `FORBIDDEN` | 403 | 403 | 200，仅返回 11 个建单最小字段 | 按维修员自助建单 schema 处理；伪造字段被 strict schema 拒绝 |
| 库管 | 403 `FORBIDDEN` | 403 | 403 | 403 | 403 |
| 客服/管理员 | 按权限允许 | 按权限允许 | 按权限允许 | 按权限允许 | 按角色进入手工建单或自助建单分支 |

补充：

- 维修员 `sn-lookup` 响应仅包含：`deviceId`、`serialNo`、`productSeries`、`model`、`customerId`、`customerName`、`storeId`、`storeName`、`storeAddress`、`storeContactName`、`storeContactPhone`；不含设备编号、品牌、保修、客户联系人、内部备注、其他工单或档案时间戳。
- 客服首次确认匹配工单时的 `SERVICE_UPDATE_INFO` 与 `SERVICE_CONFIRM` 均按预期写入，操作人快照和状态转换正确。

### 4.2 页面导航越权验证

- 匿名访问 `/admin/repairs/pending` 重定向到 `/login`。
- 维修员访问 `/admin/repairs/pending` 重定向到 `/m`。
- 库管访问 `/admin/repairs/pending`、`/m/work-orders/new`、`/admin/work-orders/new` 均重定向到 `/admin`。
- 客服/管理员仅看到对应工作台入口，未出现客户运营扩展、候选匹配或新客户内联入库页面。

### 4.3 范围检查（防止冒充实现）

执行源码搜索（`src/app`、`src/components`、`src/modules`，排除 Prisma 生成目录），关键词包括“客户运营 / candidate / 候选 / inline / 内联 / 客户池 / supplier / 供应商”，结果仅为：

- 导航和客户页面说明性文案：“基础客户和门店档案，不包含客户运营扩展”“不包含客户运营扩展详情”。
- 重复提示候选计算中的局部变量 `candidates`（`src/modules/work-orders/duplicate-hints.ts`）和公开 URL 主机候选解析 `candidate`（`src/modules/work-orders/public-url.ts`）。
- 样式类名中的 `inline`/`inline-block`/`inline-flex` 等 CSS 属性。

结论：

- 未发现客户运营扩展、候选匹配、新客户内联入库的页面、API、服务或数据库表实现。
- 源码中仅有“不包含客户运营扩展”的明确说明，未以静态页面、假数据或 Mock 方式冒充实现。
- 公开报修/建单数据均走真实数据库与事务；不匹配 SN 不会自动创建客户、门店或设备档案。
- 冻结文档 `git diff` 为空，未修改需求基线、技术架构、任务记录和交接文档。

## 5. 自动化门禁与测试结果

本地环境（Node 24.24.0 / pnpm 12.26.0，基线 `93df447`）：

- `pnpm lint`：通过。
- `pnpm typecheck`：通过。
- `pnpm test:unit`：20 个测试文件、112 项测试全部通过。
- `pnpm build`：Next.js 16.5.3 生产构建通过。

远程隔离环境：

- 全量集成测试在干净临时库上串行执行（`pnpm prisma generate && pnpm vitest run tests/integration --no-file-parallelism`）：14 个测试文件、71/71 项全部通过。
- 覆盖集成测试文件：`auth`、`customers`、`devices`、`device-sn-lookup`、`manual-work-orders`、`technician-work-orders`、`public-report-order`、`public-upload`、`pending-repairs`、`repair-confirmation`、`work-order-idempotency-duplicates`、`test-seed`、`user-management`、`users-audit`。
- 说明：并行运行全量集成测试时，`tests/integration/public-upload.test.ts` 曾因多个测试文件共享同一 LocalStack 临时桶、并发上传对象干扰暂存列表断言而出现 1 项失败；重置临时库后串行执行 71/71 全部通过。该现象属于测试隔离问题，不是业务接口失败；后续可考虑为集成测试分配独立临时桶前缀或隔离文件并行。

## 6. 已知限制与未关闭项

1. **LocalStack S3 匿名拒绝限制：** 测试环境 LocalStack 4.14.0 不执行 S3 匿名拒绝的预期行为（即使私有 ACL、Public Access Block 均为 true，匿名 GET 仍可能返回 200）。验收不声称模拟器直接验证了匿名拒绝 403；生产/真实 S3 环境需按私有桶策略复核。
2. **自签名证书浏览器限制：** 测试服务器 HTTPS 使用自签名证书，应用内浏览器不信任该证书；因此隔离环境浏览器端到端验收使用临时 HTTP 端口容器，主测试环境匿名扫码入口使用主应用 HTTP 端口 `3000` 浏览器操作，登录态流程通过带证书校验的 HTTPS 请求完成。未修改宿主机既有 Nginx 80 端口服务，也未将私钥带出服务器。
3. **集成测试隔离：** 全量集成测试并行执行时共享 LocalStack 临时桶可能互相干扰，建议后续为测试桶增加文件级隔离或统一串行执行；本次已用干净临时库串行全量通过。
4. **冻结文档与交付：** 本报告未改动冻结文档；`6a4adc0` 已推送 `origin/main` 并部署到主测试环境。隔离临时环境资源已清理；主测试环境验收后已按确认清理 4 张验收工单、6 条事件、临时客户/门店/设备及 3 条对应审计记录，主测试库恢复 `users=5`、`customers=0`、`stores=0`、`devices=0`、`work_orders=0`、`events=0`、`audit_logs=109`、`attachments=0`；主测试环境 HTTPS `/api/health/ready` 正常，无临时脚本/Cookie 残留。
