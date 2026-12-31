# ClickFlow

[![CI](https://github.com/weide0619/clickflow/actions/workflows/ci.yml/badge.svg)](https://github.com/weide0619/clickflow/actions/workflows/ci.yml)

**高可靠业务流程自动化机器人平台** · *Resilient Business Process Automation*

Node.js 22 · TypeScript (strict) · Playwright · SQLite WAL + Drizzle ORM · Next.js 16 App Router · Tailwind CSS v4 · Zod · Vitest

> 面向企业后台批量录入与文档归档场景：**批次级幂等** + **`UNKNOWN` 远端对账恢复** + **不可伪造的对账报告**。不抓取任何真实外部网站，所有自动化目标都是仓内自带的 `mock-portal/`。

![ClickFlow 招牌演示](docs/demo.gif)

> 实录：第 18 行提交后远端已写入但响应失联 → 批次安全停在 `UNKNOWN` 并保留截图/DOM → 一键恢复先按 business key 对账找回原回执 `RCP-0018`（零重复 POST）→ 继续 19–30 → 对账报告 `30/30 · 0 重复 · 0 遗漏`。

![Control room](docs/screenshots/01-control-room.png)

---

## 1. 两个核心场景（v1 严格收敛）

| 场景 | 说明 | 招牌可靠性点 |
|---|---|---|
| **Excel-to-Form Assistant** | 从 `demo-data/form_batch_30rows.xlsx` 读取 30 行业务录入单，由 Playwright 逐行填入 legacy Service Entry 表单 | 提交前先落盘 `SUBMITTING`；断网/超时/页面崩溃 → `UNKNOWN` 并中止，**绝不盲目重 POST**；恢复先 `GET /api/records?businessKey=` 对账，远端已存在则回填原回执 `RECONCILED_EXISTING` |
| **Invoice Collector** | 3 页共 18 份真实可下载 PDF 模拟发票，分页拉取归档 | 断点续跑：恢复时先重验已归档文件 SHA-256，跳过 `SUCCESS` 且不重复下载；`%PDF-` 魔数校验；下载日志证明每份只下载一次 |

**明确不做**：无代码拖拽画布、真实外部商业网站抓取、Redis/Kafka、多场景拼盘。

---

## 2. 招牌故障场景：远端已写、响应丢失（`UNKNOWN` 对账恢复）

```mermaid
sequenceDiagram
    participant R as ClickFlow Runner
    participant DB as SQLite batch_items
    participant P as Mock Portal (4010)

    R->>DB: UPDATE ORD-0018 → SUBMITTING (attempts+1)
    R->>P: POST /api/records (Playwright 填表提交)
    P->>P: 写入 records + 生成 RCP-0018
    P--xR: 挂起不返回（响应丢失，驱动 4s 超时）
    R->>DB: ORD-0018 = UNKNOWN + last_error + 截图/DOM
    R->>DB: 批次 = NEEDS_RECOVERY（19–30 保持 PENDING，不触碰）
    Note over R,DB: 人工/控制台点击【Run reconciliation recovery】
    R->>P: GET /api/records?businessKey=ORD-2026-0018
    P-->>R: 已存在 RCP-0018
    R->>DB: ORD-0018 = SUCCESS, remote_receipt_id=RCP-0018, reconciled=true
    R->>DB: run_items.action_taken = RECONCILED_EXISTING（0 次重复 POST）
    R->>P: 继续提交 ORD-0019 … ORD-0030
    R->>DB: 对账报告 30/30 · duplicate 0 · missing 0 · faults 1 · reconciled 1
```

**自动化证据**（`tests/l3-chaos/drop-after-write.spec.ts`，真实 Next 服务 + 真实 mock portal + 真实 Chrome）：

- 初始运行停在第 18 行：`ORD-2026-0017 = SUCCESS`、`ORD-2026-0018 = UNKNOWN`、`ORD-2026-0019..0030 = PENDING`；报告 `input=30 written=18 duplicate=0 missing=12 faults=1 reconciled=0`；
- 失败截图可从 `GET /api/batches/[id]/artifacts/screenshots/...` 打开并真实渲染；运行日志含 `UNKNOWN ORD-2026-0018 … halting run (no blind retry)`；
- 直接查 mock portal：初始 records=18，`ORD-2026-0018` 只有 1 条 `RCP-0018`，`write_attempts` 中该键只有 1 次 `DROPPED_AFTER_WRITE`；
- 恢复后：批次 `COMPLETED`，报告 `30/30 · duplicate 0 · missing 0 · faults 1 · reconciled 1`，portal records=30 且每个 business key 恰好 1 条，`ORD-0018` 的写尝试仍是 **1 次**；`form_batch_result.xlsx` 中该行 `SUCCESS / RCP-0018 / reconciled YES`。

---

## 3. 界面速览

| 初始运行停在 UNKNOWN（截图 + 报告 + 日志） | 恢复完成，对账平衡 |
|---|---|
| ![UNKNOWN halted](docs/screenshots/02-batch-unknown-halted.png) | ![Reconciled](docs/screenshots/03-batch-reconciled.png) |

| 发票断点续跑完成 | Mock Portal 表单靶场 |
|---|---|
| ![Invoice resume](docs/screenshots/04-invoice-reconciled.png) | ![Portal form](docs/screenshots/07-portal-form.png) |

---

## 4. 快速开始

要求：Node.js ≥ 22、npm；本机 Chrome（Playwright 使用 `channel: chrome`，CI 用 Chromium）。

```bash
cd D:\Dev\portfolio\clickflow
npm install
npm run db:seed          # 生成 demo-data/form_batch_30rows.xlsx（30 行，已校验）

# 终端 1：启动 mock portal（4010）
npm run dev:portal
# 终端 2：启动控制台（3000）
npm run dev
# 打开 http://localhost:3000
```

生产模式：`npm run build` 后分别 `npm run portal:serve` 与 `npm start`。

**演示路径**

1. 控制台默认勾选 **Drop response after write @ ORD-2026-0018** → 点击 **Run 30-row batch**。
2. 批次页实时日志滚动；约 5 秒后停在第 18 行 `UNKNOWN`，报告显示 `18 written / 12 missing / 1 fault`，右侧出现失败截图。
3. 点击 **Run reconciliation recovery**：自动清除故障并启动 `RECOVERY` 运行；日志出现 `SKIPPED_DONE ×17`、`RECONCILED ORD-2026-0018 → RCP-0018`、`SUBMITTED 19..30`，报告变为 `30/30/0/0/1/1`，可下载 `form_batch_result.xlsx`。
4. 回到 Control room，默认勾选 **Invoice page timeout @ Page 2** → **Collect 18 invoices** → 停在 6 份已归档 / 12 份待处理 → 点击恢复 → 跳过第 1 页（不再加载、不再下载）→ 18 份 PDF 全部校验归档。
5. 可勾选 **Fail before write (HTTP 500)** + **DOM variant** 观察：500 确认未写入 → `FAILED`，运行继续；恢复只重试失败行；按钮文案变为 “Send entry” 时韧性定位器降级链仍可点击。

**Mock portal**：`http://127.0.0.1:4010`，登录 `demo / demo123`；`GET /api/records`、`GET /api/records?businessKey=`、`GET /api/invoices`、`GET /api/downloads`、`GET /api/attempts`、`POST /api/faults`、`POST /api/faults/reset`、`POST /api/admin/reset`。

---

## 5. 测试与实测基准

```bash
npm run typecheck   # TypeScript strict
npm test            # Vitest：27 个测试 / 5 个文件（L1 单测 + L2 数据库/恢复引擎）
npm run test:e2e    # 先生产构建，再跑 Playwright：3 个真实浏览器混沌 E2E
npm run benchmark   # 真实 Playwright + 内嵌 mock portal 的端到端基准，写入 docs/benchmark-result.json
```

**最近一次本地验证（2026-12-31，Windows / Node 22.23.4 / Chrome）**

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过 |
| `npm test` | **27 passed / 27**（5 个文件，约 6s） |
| `npm run test:e2e` | **3 passed / 3**（约 40s）：`drop-after-write`、`invoice-resume`、`fault-variants` |
| `npm run benchmark` | Excel 30 行断联+恢复 **8.45s**；发票 18 份第 2 页超时+续跑 **6.02s** |

**实测基准**（`scripts/benchmark.ts`，2026-12-31，结果存 [`docs/benchmark-result.json`](docs/benchmark-result.json)）：

- 硬件：`11th Gen Intel(R) Core(TM) i5-11400H @ 2.70GHz` · 12 线程 · 39.6 GB RAM · `win32 10.0.26300 (x64)` · Node `v22.23.4` · browser `chrome`
- Excel-to-Form（30 行，drop@18 + 对账恢复）：初始 `6458ms` + 恢复 `1994ms` = **`8452ms`**；最终 `30/30 written · duplicate 0 · missing 0 · faults 1 · reconciled 1`
- Invoice Collector（18 份，第 2 页超时 + 断点续跑）：初始 `4675ms` + 恢复 `1347ms` = **`6022ms`**；最终 `18/18 archived · duplicate 0 · missing 0`

> 以上为本机单次实测值，不含任何估算或虚标；不同硬件/网络环境会有差异。

**测试分层**

- **L1**：状态机流转（`UNKNOWN` 不得直接重试、合法迁移）、对账报告纯函数（重复/遗漏/部分完成/跨批过滤）、Excel 校验（30 行、别名表头、重复键、非法金额、空表）。
- **L2**：`PRIMARY KEY (batch_id, business_key)` 约束、并发启动同一批次 `409 BATCH_ALREADY_RUNNING`、`COMPLETED` 不可重开；用真实内嵌 mock portal + 假驱动验证 UNKNOWN→对账零重提、远端不存在才重提、5xx→FAILED→仅重试失败行、发票第 2 页超时→跳过第 1 页→18 份 SHA-256 归档。
- **L3**：真实浏览器 E2E（Playwright + Chrome）走完整 UI/API 流程，直接核对 portal records / attempts / download counts 与磁盘 PDF / 导出 Excel。

---

## 6. 目录与 API

```text
clickflow/
├── mock-portal/                 # 4010 靶场：server.ts / db.ts / pages.ts / invoices.ts / fault-control.ts
├── src/
│   ├── app/                     # Next.js 控制台 + API Routes
│   │   ├── api/batches/         # POST 启动 / GET 列表 / [id] 详情 / recover / stream(SSE) / result.xlsx / artifacts
│   │   └── batches/[batchId]/   # 批次详情页
│   ├── components/              # Launcher、BatchDetailView、状态徽标、BatchTable
│   ├── core/                    # types / faults / state-machine / reconciler / errors
│   ├── db/                      # Drizzle schema、WAL client、幂等迁移、runtime
│   └── engine/                  # drivers(Playwright)、runner、store、portal-client、excel
├── scripts/                     # seed-demo-data、benchmark、start-e2e/portal、截图、GIF
├── demo-data/form_batch_30rows.xlsx
├── tests/{l1-unit,l2-db,l3-chaos,helpers}
└── docs/{architecture.md,engineering-decisions.md,benchmark-result.json,screenshots,demo.gif}
```

| 方法与路径 | 说明 |
|---|---|
| `POST /api/batches` | 校验/读取输入 → 重置靶场并注入故障 → 创建批次与 PENDING 明细 → 启动初始运行（后台），返回 `202 {batchId, runId}` |
| `GET /api/batches` / `GET /api/batches/[id]` | 批次列表 / 完整详情（items、runs、runItems、steps、faultEvents、latestReport、reports） |
| `POST /api/batches/[id]/recover` | 清除故障并原子抢占批次启动 `RECOVERY` 运行；已运行中或已完成返回 `409` |
| `GET /api/batches/[id]/stream` | SSE：运行中每 300ms 推送完整快照，终态推最后一次后关闭 |
| `GET /api/batches/[id]/result.xlsx` | 下载 `form_batch_result.xlsx` |
| `GET /api/batches/[id]/artifacts/[...path]` | 读取批次证据（截图/DOM/PDF），严格防路径穿越，DOM 以 `text/plain` 返回 |
| `GET /api/health` | 健康检查 |

---

## 7. 架构与工程决策

- [`docs/architecture.md`](docs/architecture.md)：组件图、状态机、批次 Schema、SSE/执行时序、API、部署。
- [`docs/engineering-decisions.md`](docs/engineering-decisions.md)：10 条 ADR — 为什么必须拆 `batches`/`batch_items` 复合主键、为什么引入 `UNKNOWN` 与对账、为什么断联故障用“挂起响应”而不是立刻 RST（避免浏览器自动重试造成假重复）、为什么发票恢复要重验 SHA-256、为什么对账报告从三源独立计算、证据与安全边界等。

---

## 8. 已知边界

- **仅面向仓内 `mock-portal/`**，不抓取任何真实外部网站；未实现无代码画布、分布式队列、多机调度。
- **单进程后台执行**：运行状态落在 SQLite，Next 进程重启后若某批次停在 `RUNNING`，没有活动 run 锁但状态仍是 RUNNING；可调用 `/recover` 或新增批次继续（`beginRun` 只拦截活跃 RUNNING run 与 COMPLETED 批次）。生产化应加启动时清理/外部 worker。
- **SSE 为进程内流**：多实例部署需改用共享事件总线；当前为单机 SQLite 本地部署。
- **`form_batch_result.xlsx` 在运行终态后写入**，若写入失败会记录 WARN 日志但不改变批次状态。
- **登录会话**为 mock portal 内存 Map，重启即失效；仅用于本地演示。
- **基准数字**为单机单次实测，已注明硬件与日期，不代表生产吞吐承诺。
