# 阶段 1 验收报告（T1.8）

- 日期：2026-12-23
- 基线提交：`08e4551 feat: throttle failed login attempts`
- 范围：T1.8a 四角色种子、T1.8b HTTPS 验收、T1.8c 空库恢复与阶段门禁
- 状态：实现与本地/远程验证完成；T1.8 已提交推送（`f063874`），GitHub Actions `CI` 运行 `51257276808` 成功
- 说明：本次未修改冻结的需求基线、技术架构、`development-task-breakdown.md` 任务记录和 `project-handoff-deepseek.md` 交接文档

## 1. T1.8a 四角色种子

实现文件：

- `scripts/seed-test-users.ts`
- `tests/unit/seed-test-users.test.ts`
- `tests/integration/test-seed.test.ts`
- `package.json`（`seed:test-users` 脚本）

种子账号：

| 用户名 | 角色 | worker_type |
|---|---|---|
| `test-admin` | ADMIN | null |
| `test-service` | CUSTOMER_SERVICE | null |
| `test-warehouse` | WAREHOUSE | null |
| `test-tech-internal` | TECHNICIAN | INTERNAL |
| `test-tech-outsourced` | TECHNICIAN | OUTSOURCED |

安全与幂等控制：

- 每个账号独立生成 Argon2 哈希，不保存明文密码。
- 要求 `SEED_TEST_CONFIRM=test-only` 且 `SEED_TEST_PASSWORD` 长度 8–128；拒绝 `NODE_ENV=production` 或 `APP_ENV=production`。
- 使用事务级 advisory lock；重复执行跳过已存在账号；已有账号角色或维修属性不一致时报错且不覆盖。
- 测试密码通过测试服务器上的受限文件或环境变量提供，不在仓库、文档、日志或输出中记录。

远程验证结果：

- 首次在空用户表执行：`created=5 existing=0`。
- 第二次执行：`created=0 existing=5`。
- 当前主测试库查询：`users=5`、`active_seed=5`、角色与维修属性分布正确、`login_attempts=0`。
- 远程集成测试包含种子用例，22/22 通过。

## 2. T1.8b HTTPS 验收

实现文件：

- `docker-compose.test.yml`：新增 `https` 服务，映射 `443:443`，等待 `app` 健康后启动。
- `deploy/nginx-https.conf`：Nginx TLS 反向代理，转发到 `app:3000`，传递 `Host`、`X-Forwarded-Proto=https` 等头。
- `.gitignore`、`.dockerignore`：排除 `certs/`，证书和私钥不进入仓库或镜像构建上下文。
- 远程 `.env`：`AUTH_USE_SECURE_COOKIES=true`；app 镜像重建并重建容器。
- 证书：远程自签名证书，SAN 为 `IP:192.168.1.150,DNS:localhost`，有效期至 2027-12-23；私钥未离开服务器、未写入仓库。

验证结果（`https://192.168.1.150`，curl 使用远程 `certs/server.crt` 作为 CA 校验）：

- `/api/health/live` 返回 200；`/api/health/ready` 返回 200 且 `database: up`。
- `/login` 返回 200；TLS 握手校验结果 `ssl_verify_result=0`。
- 会话 Cookie：`__Secure-authjs.session-token`，属性包含 `HttpOnly; Secure; SameSite=Lax`；CSRF Cookie 同样为 `Secure`。
- 五个种子账号均已通过 HTTPS 完成登录与 `/api/auth/me` 200 验证：管理员、客服、库管、内部维修、外包维修；外包维修还验证了 `workerType=OUTSOURCED`、`/m` 200、`/admin` 重定向 `/m`、`/api/v1/users` 403。
- 管理员退出登录返回 200；退出后原会话令牌与清除后的 Cookie 访问 `/api/auth/me` 均为 401。
- 账号停用：管理员通过 HTTPS 停用 `test-tech-internal` 返回 200；其已有会话立即 401；停用状态下登录不发放会话；重新启用后登录恢复并 `/api/auth/me` 200。
- 导航与越权（HTTPS）：
  - 管理员：`/admin/users`、`/admin/roles` 200，`/m` 重定向 `/admin`，`/api/v1/users` 200。
  - 客服：`/admin`、`/admin/repairs/pending` 200，`/admin/users` 重定向 `/admin`，`/m` 重定向 `/admin`，`/api/v1/users` 403。
  - 库管：`/admin`、`/admin/parts` 200，`/admin/users` 重定向 `/admin`，`/m` 重定向 `/admin`，`/api/v1/users` 403。
  - 维修人员：`/m` 200，`/admin`、`/admin/users` 重定向 `/m`，`/api/v1/users` 403。
- 宿主机既有 Nginx 80 端口服务未修改，远程访问 `http://127.0.0.1/` 仍返回 200；HTTPS 独立监听 443。
- `https` 容器日志无 nginx error/emerg/crit；`app`、`https`、`postgres`、`localstack` 容器运行，`postgres`/`localstack`/`app` 健康检查均正常。

已知限制：

- 应用内浏览器不信任自签名证书，直接打开 `https://192.168.1.150/login` 报 `ERR_CERT_AUTHORITY_INVALID`。本次未修改 Windows/浏览器信任库；HTTPS 业务验收通过 `curl --cacert` 完成。如需浏览器图形界面验收，需人工导入该证书到信任库或替换为受信任证书。
- 原 `app` 的 3000 端口映射保持原样；生产环境的端口收敛与证书管理属于后续上线加固范围。

## 3. T1.8c 空库恢复与阶段门禁

### 3.1 可重复恢复演练脚本

新增脚本：`scripts/restore-drill.sh`

执行方式（在测试服务器 `/home/ccl/after-sales-test` 目录，需要可访问 Docker 的权限）：

```bash
sudo bash scripts/restore-drill.sh
```

脚本流程（全部在临时库执行，不触碰主测试库或生产数据）：

1. 创建两个全新的空数据库：`after_sales_drill_<run>_src`、`after_sales_drill_<run>_dst`。
2. 对源空库确认公共表数量为 0，运行 Prisma 迁移并确认 4 个迁移全部应用、`prisma migrate status` 为最新。
3. 用 `node scripts/seed-test-users.ts` 写入 5 个测试种子账号并校验角色/维修属性分布。
4. 使用 `pg_dump -Fc` 备份源库，校验 `pg_restore --list` 可读，记录文件大小和 SHA-256。
5. 确认目标库仍为空后，使用 `pg_restore --no-owner --exit-on-error` 恢复到目标库。
6. 对比源库与恢复库的迁移数、表数、用户数、角色分布；对恢复库运行 `prisma migrate status`、生成 Prisma Client 并运行集成测试 22 项。
7. 清理两个临时库和 dump 文件，检查无 `after_sales_drill_%` 残留。

连续两次执行结果：

| 项目 | 第一次 | 第二次 |
|---|---|---|
| 源/恢复库运行 ID | `20261223132137_1493837` | `20261223132152_1499507` |
| 源库初始公共表数 | 0 | 0 |
| 空库应用迁移数 | 4 | 4 |
| 种子写入 | created=5 | created=5 |
| 备份 dump 大小 | 9843 bytes | 9842 bytes |
| 备份 SHA-256 | `ff09442ae724471a834147733f6b3987717afec3c497c2169c2042a66d2368f0` | `e866a0e17726728872120df0d280a4fb67ffeeaddd20ef377f7412c46d60fec6` |
| 恢复库校验 | 迁移 4、用户 5、表 4、角色分布一致 | 迁移 4、用户 5、表 4、角色分布一致 |
| 恢复库集成测试 | 4 文件 22/22 通过 | 4 文件 22/22 通过 |
| 恢复后种子账号 | 5 个 ACTIVE 保留 | 5 个 ACTIVE 保留 |
| 临时库/dump 清理 | 已清理，残留 0 | 已清理，残留 0 |
| 结果 | PASS | PASS |

### 3.2 阶段门禁检查结果

本地环境（Node 24.24.0 / pnpm 12.26.0）：

- `pnpm prisma:generate`、`pnpm prisma:validate`（使用 CI 占位环境变量）通过。
- `pnpm lint` 通过。
- `pnpm typecheck` 通过。
- `pnpm test:unit`：9 个测试文件 45/45 通过。
- `pnpm build`：Next.js 16.5.3 生产构建通过。

远程测试环境：

- 主测试库 `after_sales_test`：4 个迁移全部已应用，`prisma migrate status` 显示 `Database schema is up to date!`。
- 主测试库集成测试：4 个测试文件 22/22 通过。
- 主测试库状态：`users=5`、`active_seed=5`、`migrations=4`、`login_attempts=0`、`drill_dbs=0`；无验收临时用户或演练库残留。
- 容器：`app`（healthy）、`https`（Up）、`postgres`（healthy）、`localstack`（healthy）。
- HTTPS `/api/health/ready` 返回 200。
- 导航与越权结果见 T1.8b 章节；空库迁移与恢复见 3.1 章节。
- GitHub Actions：`CI` 工作流在提交 `f063874` 上运行 `51257276808`，结论 `success`；包含 PostgreSQL 服务、Prisma generate/validate/migrate deploy、lint、typecheck、unit、integration 和 build。

## 4. 待办与未关闭项

1. **T1.8 提交与 CI：** 已关闭。T1.8 提交 `f063874` 已推送至 `origin/main`，GitHub Actions 运行 `51257276808` 成功。
2. **HTTPS 浏览器信任：** 自签名证书未导入测试机信任库；如需 Edge/应用内浏览器直接进行 HTTPS 图形验收，需先人工确认信任该证书或部署受信任证书。
3. **主分支自动部署测试环境：** 当前测试环境仍为受控手动部署；测试服务器位于内网，GitHub 托管 runner 无法直接访问，需用户决定采用自托管 runner 或其他受控部署方案后再配置。
4. **冻结文档更新：** 本报告未改动冻结文档；如需把 T1.8 执行记录同步到任务记录和交接文档，需用户明确授权。
