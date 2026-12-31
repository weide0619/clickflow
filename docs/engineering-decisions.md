# ClickFlow 工程决策记录（Engineering Decisions）

> 记录 ClickFlow 里真正影响可靠性的取舍，作为维护说明与面试答辩素材。

---

## ADR-001 为什么必须有 `batches` + `batch_items`，且主键是 `(batch_id, business_key)`

**背景**：一次真实业务任务（30 行录入、18 份发票）可能因为断网或故障分成多次运行（run）。如果幂等键只建在 run 维度（例如 `UNIQUE(run_id, item_key)`），恢复时新建 run 后，同一个业务键在“新 run”里没有任何约束，仍会被重复提交。

**决策**：

- `batches` 表示一次逻辑业务任务，`batch_items` 表示该任务的业务项台账，**联合主键 `(batch_id, business_key)`**；`runs` 记录每一次执行尝试（`INITIAL` / `RECOVERY`），只是对同一份 `batch_items` 的再次处理。
- 每行的状态（`PENDING/SUBMITTING/SUCCESS/FAILED/UNKNOWN/SKIPPED`）、`attempts`、`remote_receipt_id`、`last_error`、`last_screenshot_path` 都落在 `batch_items` 上，跨 run 共享。
- `run_items` 只追加每次 run 对某键做了什么（`SUBMITTED / RECONCILED_EXISTING / SKIPPED_DONE / MARKED_UNKNOWN / FAILED / DOWNLOADED`），不承载幂等状态。

**放弃的方案**：只在 `runs` 上做幂等、或恢复时重新导入一份新输入。前者无法阻止跨 run 重提；后者会丢失“第 18 行已经 `UNKNOWN`”的上下文。

**代价**：`batch_items` 行会被后续 run 更新；完整审计依赖 `run_items` + `run_steps` + `reconciliation_reports` 的追加历史。

---

## ADR-002 `UNKNOWN`：为什么断联后绝不能直接重试

**背景**：POST 提交后出现超时/断网/页面崩溃时，客户端无法判断远端是否已经提交成功。直接重试会带来两种风险：远端已写入 → 重复业务记录；远端未写入 → 至少不重复。只靠“重试到成功”无法区分。

**决策**：

- 提交前先把 `batch_items.status` 持久化为 `SUBMITTING` 并 `attempts+1`，然后才点击提交。
- 收到 `2xx + receiptId` → `SUCCESS`；收到明确 `5xx`（mock portal 的 `failBeforeWriteAtKey`，确认未写入）→ `FAILED` 并继续后续行；超时/断网/驱动异常 → `UNKNOWN`，保存整页截图 + DOM 快照 + `last_error`，**立即中止本次 run**，后续行保持 `PENDING`，批次置 `NEEDS_RECOVERY`。
- 恢复运行时，`UNKNOWN`（以及进程崩溃可能遗留的 `SUBMITTING`）**先调用 `GET /api/records?businessKey=...` 对账**：
  - 远端已存在：回填原始 `remote_receipt_id`，标记 `SUCCESS`，`run_items.action_taken = RECONCILED_EXISTING`，**不发起 POST**；
  - 远端不存在：才 `UNKNOWN → SUBMITTING` 安全重提；
  - `FAILED`（确认未写入）：恢复时直接重试。
- 纯函数 `resolveUnknownOutcome(remoteExists)` 固化这一分支；`UNKNOWN → FAILED` 等非法迁移被状态机拒绝。

**放弃的方案**：

- 自动指数退避重试：对“远端已写”的歧义错误是重复写入的根源。
- 给表单加唯一键让远端 409 兜底：真实 legacy 表单往往没有业务唯一约束（mock portal 的 `records` 故意不设 `UNIQUE(business_key)`，让重复真的可能发生、可被 `duplicate_count` 度量）。

**实现坑（已踩并修正）**：最初 mock portal 在写入后立刻 `socket.destroy()` 模拟断联，结果 Chrome 在复用的 keep-alive 连接被重置时**自动重发了 POST**，导致同一行写入两次（对账报告 `duplicate_count=1` 如实抓出）。改为**写入后挂起响应不返回**（20 秒后兜底销毁），浏览器 fetch 保持 pending、不会自动重试；驱动 4 秒超时后判 `AMBIGUOUS`。这与“远端已写但客户端失联”的语义一致，且真实 E2E 证明 `write_attempts` 中该键仅 1 次。

---

## ADR-003 为什么对账报告从三个独立来源计算

**背景**：如果对账报告直接相信本地 `batch_items`，那么“本地以为成功但远端其实没写”或“重复写了两次”都无法发现，报告就失去意义。

**决策**：`buildExcelReconciliationReport` 同时接收：① 原始输入行；② 本地 `batch_items`；③ **实时** `GET /api/records` 返回的远端记录。对每个输入 key 统计远端条数：≥1 计入 written，0 计入 missing，超出 1 的部分计入 duplicate。发票场景用本地归档文件 + portal `/api/downloads` 计数交叉核对。报告在每次 run 结束时落 `reconciliation_reports`（不可变 JSON），并在详情页以 6 个指标卡展示。

**代价**：对账依赖远端查询成功；查询失败时报告会记 ERROR 日志并按已获取的数据计算（不伪造 0 缺失）。

---

## ADR-004 证据保存与 DOM 快照安全

**决策**：`UNKNOWN`/`FAILED` 时由 Playwright 截整页 PNG 并把 `page.content()` 写成 HTML，路径存于 `batch_items.last_screenshot_path` 与 `run_items.screenshot_path`，文件位于 `data/artifacts/<batchId>/screenshots/`（gitignore）。下载接口 `/api/batches/[id]/artifacts/[...path]` 拒绝 `..`/绝对路径/反斜杠并校验解析后路径仍位于批次目录；**HTML 以 `text/plain` 返回**，防止 DOM 快照里的脚本在控制台源下执行（存储型 XSS 防护）。

**边界**：证据目录未加密；生产环境应对 artifacts 加访问控制与保留策略。

---

## ADR-005 发票断点续跑：重验 SHA-256、整页跳过、门户下载日志

**决策**：

- 每份发票归档为 `invoices/<invoiceNo>.pdf`，先校验响应以 `%PDF-` 开头，再计算 SHA-256 存入 `payload_json`。
- 恢复运行开始时，对 `SUCCESS` 项重验磁盘文件存在且 SHA-256 一致；一致 → `SKIPPED_DONE`（`run_items` 记录），不一致/缺失 → 重置为 `PENDING` 重新下载。
- 若某页所有发票均已 `SUCCESS`，**整页跳过**（不 `goto` 页面）；第 2 页超时后恢复只加载第 2、3 页。
- `mock-portal` 记录每次 `/invoices/<no>/download` 到 `download_events`，对账报告用 `/api/downloads` 计数计算 `duplicate_count`；E2E 直接断言 18 个发票计数全为 1、第 1 页未重新下载。

**放弃的方案**：仅凭本地 `SUCCESS` 标记跳过而不校验文件——文件被删/损坏时会静默漏归档。

---

## ADR-006 故障靶场用独立 Node HTTP 服务 + 独立 SQLite

**决策**：`mock-portal/` 不依赖 Next.js，直接 `node:http` + `better-sqlite3`，端口 4010，独立数据库 `data/mock-portal.db`。原因：① 可以精确控制响应（挂起、5xx、延迟超时）；② 与 ClickFlow 数据库物理隔离，对账是真正的跨库核对；③ 测试可 `createPortalServer({port:0})` 内嵌启动，Vitest L2 无需外部进程。

**故障类型**：`dropResponseAfterWriteAtKey`（写入并生成回执后挂起响应）、`failBeforeWriteAtKey`（写前 500）、`domVariant`（按钮文案变 “Send entry”）、`invoiceFailPage`（指定页挂起 6s 后 504）。

**domVariant 韧性定位**：提交按钮定位链 `getByRole('button', {name:/^Submit entry$/i})` → `/^Send entry$/i` → `/submit|send|save/i` → `#entry-submit` → `button[type=submit]`；E2E `fault-variants` 开启 `domVariant` 后 30 行仍全部提交成功。

---

## ADR-007 批次防重入：`BEGIN IMMEDIATE` + 活跃 run 检查

**决策**：`beginRun` 在 `BEGIN IMMEDIATE` 事务中检查：批次存在、批次未 `COMPLETED`、不存在 `status='RUNNING'` 的 run；通过后插入新 run 并把批次置 `RUNNING`。并发启动同一批次时第二个请求得到 `409 BATCH_ALREADY_RUNNING`；已完成批次恢复得到 `409 BATCH_ALREADY_COMPLETED`。`finishRun` 同时更新 run 与 batch 状态（`COMPLETED` 或 `NEEDS_RECOVERY`）。

**放弃的方案**：仅用进程内 `Set` 锁——多进程/重启即失效；数据库活跃 run 检查是最终权威，进程内只用于触发后台执行。

**边界**：若 Next 进程在 run 中途崩溃，DB 会留下 `RUNNING` run 与 `SUBMITTING` 项；当前版本未实现启动时自动清扫，`SUBMITTING` 在恢复时会被当作歧义状态先对账（安全），但 `RUNNING` run 需人工/后续版本清理（README 已声明）。

---

## ADR-008 输入校验与结果工作簿

**决策**：`parseFormWorkbook` 用 `exceljs` 读取，表头别名映射（`business_key/key`、`customer_name/customer` 等），保留 Excel 原始行号；拒绝缺表头、重复业务键、非法金额（`0`、三位小数、非数字）、空键、空表。运行结束后 `writeFormResultWorkbook` 输出 `Batch Result`（业务列 + `final_status` + `remote_receipt_id` + `attempts` + `reconciled` + `last_error`，状态底色）与 `Metadata` 两个 sheet；批次状态在写文件前已落库，避免元数据写成 RUNNING。

**边界**：当前仅支持 `.xlsx` 单工作表；金额按字符串保留原格式，不做浮点换算。

---

## ADR-009 实时日志用 SSE 全量快照，而不是 WebSocket/轮询

**决策**：`GET /api/batches/[id]/stream` 每 300ms 读取一次 `getBatchDetail` 并推送完整 JSON 快照（`data: {...}\n\n`，**不带自定义 event 名**，客户端用 `EventSource.onmessage` 接收）；批次进入终态后推最后一条并关闭。客户端收到终态后主动 `close()`，恢复时通过 `streamTick` 重新建立连接。

**踩坑**：最初发送 `event: batch`，而客户端只监听 `onmessage`（只接收默认 `message` 事件），导致页面永远停在 RUNNING；改为仅 `data:` 后正常。

**放弃的方案**：WebSocket（单机演示过度设计）；纯轮询（日志实时性差、请求多）。全量快照在 30 行规模下 JSON 很小，简单可靠。

---

## ADR-010 浏览器通道与测试策略

**决策**：

- 运行时驱动与 Playwright 配置默认使用本机 Chrome（`channel: chrome`）；环境变量 `PLAYWRIGHT_CHANNEL` 非空时覆盖（CI 安装 Playwright Chromium 并设为 `chromium`）。空字符串视为未设置。
- **L1** 纯函数；**L2** 真实内嵌 mock portal + 假驱动（毫秒级验证 UNKNOWN 对账/发票续跑分支）；**L3** 真实 Next 服务 + 真实 portal + 真实 Chrome 的混沌 E2E（`drop-after-write.spec.ts` 三个用例），直接读 portal API 与磁盘文件断言，不信任 UI 文本。
- 基准脚本 `scripts/benchmark.ts` 启动真实内嵌 portal 与真实 Playwright 驱动，实测耗时写入 `docs/benchmark-result.json`，README 只引用该文件数字并注明硬件与日期。

**边界**：基准为单机单次结果；E2E 依赖本机 Chrome/Chromium；`test:e2e` 会重新构建并重置 `data/clickflow-e2e.db` 与 `data/e2e-artifacts/`。
