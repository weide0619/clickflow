# ClickFlow 架构说明

## 1. 组件总览

```mermaid
flowchart LR
    subgraph Console["Next.js 控制台 (:3000)"]
        UI["Control room / 批次详情<br/>Launcher · SSE 实时日志 · 证据查看"]
        API["Route Handlers<br/>/api/batches · recover · stream · result.xlsx · artifacts"]
        RUN["Engine<br/>runner · drivers(Playwright) · reconciler · store"]
        DB[("SQLite WAL<br/>data/clickflow.db")]
        ART["data/artifacts/<batchId>/<br/>screenshots · invoices · result.xlsx"]
    end
    subgraph Portal["Mock Portal (:4010, 独立 Node HTTP 服务)"]
        PAGES["/login /form /invoices"]
        PAPI["/api/records · /api/invoices · /api/downloads · /api/attempts · /api/faults"]
        PDB[("SQLite<br/>data/mock-portal.db")]
    end
    UI --> API --> RUN
    RUN --> DB
    RUN --> ART
    RUN -->|Playwright 浏览器| PAGES
    RUN -->|对账/下载计数| PAPI
    PAGES --> PDB
    PAPI --> PDB
```

- **控制台**：Next.js App Router，无状态服务端组件 + 客户端 `BatchDetailView`；批次页通过 SSE 订阅快照。
- **执行引擎**：`beginRun` 原子抢占批次 → 后台异步执行 `executeExcelRun` / `executeInvoiceRun` → 每次状态变化立即写 SQLite → 结束后生成对账报告、写结果文件、收尾 run/batch。
- **Mock Portal**：独立 `node:http` 服务，拥有自己的 SQLite（`records`、`write_attempts`、`download_events`）与内存故障控制器。与 ClickFlow 数据库完全隔离，对账是真正的跨库核对。

## 2. 数据模型（ClickFlow DB）

```mermaid
erDiagram
    batches ||--o{ batch_items : "1:N (batch_id)"
    batches ||--o{ runs : "1:N"
    batches ||--o{ fault_events : "1:N"
    batches ||--o{ reconciliation_reports : "1:N"
    runs ||--o{ run_items : "1:N"
    runs ||--o{ run_steps : "1:N"

    batches {
      text id PK
      text scenario_id
      text input_source
      text status
      int total_items
      int created_at
      int completed_at
    }
    batch_items {
      text batch_id PK_FK
      text business_key PK
      text payload_json
      text status
      text remote_receipt_id
      int attempts
      text last_error
      text last_screenshot_path
      int updated_at
    }
    runs {
      text id PK
      text batch_id FK
      text run_mode "INITIAL|RECOVERY"
      text status
      int started_at
      int finished_at
      int duration_ms
    }
    run_items {
      int id PK
      text run_id FK
      text batch_id
      text business_key
      text action_taken
      int duration_ms
      text screenshot_path
      int created_at
    }
    run_steps {
      int id PK
      text run_id FK
      text level
      text message
      int timestamp
    }
```

**核心约束**：`batch_items PRIMARY KEY (batch_id, business_key)`。恢复运行会新建 `runs` 行，但复用同一批 `batch_items`，因此同一个业务键在结构上不可能出现两条明细；`SUCCESS` 项被跳过，`UNKNOWN` 项必须先经对账。

辅助表：`fault_events`（实际发生的注入故障，驱动 `faults_injected`）、`reconciliation_reports`（每次 run 结束落一条不可变报告 JSON）。

## 3. 状态机

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> SUBMITTING: 提交前落盘 / attempts+1
    PENDING --> SKIPPED
    SUBMITTING --> SUCCESS: 收到 2xx + receiptId
    SUBMITTING --> FAILED: 明确 5xx（确认未写入）
    SUBMITTING --> UNKNOWN: 超时/断网/崩溃（远端可能已写）
    FAILED --> SUBMITTING: 恢复运行直接重试
    UNKNOWN --> SUCCESS: 对账发现远端记录 → RECONCILED_EXISTING
    UNKNOWN --> SUBMITTING: 对账确认远端不存在 → 安全重提
    SUCCESS --> [*]
```

批次状态：`RUNNING → COMPLETED | NEEDS_RECOVERY`；`NEEDS_RECOVERY → RUNNING`（恢复）`→ COMPLETED`。`COMPLETED` 批次再次 recover 返回 `409 BATCH_ALREADY_COMPLETED`；已有活跃 run 时返回 `409 BATCH_ALREADY_RUNNING`。

## 4. 一次 Excel-to-Form 运行的时序

```mermaid
sequenceDiagram
    participant UI as Console
    participant API as POST /api/batches
    participant ENG as Runner (background)
    participant DB as SQLite
    participant PW as Playwright + Mock Portal

    UI->>API: {scenarioId, faults, headless}
    API->>PW: POST /api/admin/reset + /api/faults
    API->>DB: createBatch (RUNNING) + 30×batch_items(PENDING)
    API->>DB: beginRun (BEGIN IMMEDIATE, INITIAL)
    API-->>UI: 202 {batchId, runId}
    UI->>API: EventSource /api/batches/[id]/stream
    loop 每行
        ENG->>DB: status=SUBMITTING, attempts+1
        ENG->>PW: 填表并点击提交（韧性定位器）
        alt 2xx + receiptId
            PW-->>ENG: RCP-XXXX
            ENG->>DB: SUCCESS + receipt + run_item(SUBMITTED)
        else 明确 5xx
            ENG->>DB: FAILED + fault_event + 截图；继续下一行
        else 超时/断联
            ENG->>DB: UNKNOWN + 截图 + DOM + fault_event + run_item(MARKED_UNKNOWN)
            Note over ENG: break，19–30 保持 PENDING
        end
    end
    ENG->>PW: GET /api/records（三源之一）
    ENG->>DB: saveReport + finishRun + form_batch_result.xlsx
    API-->>UI: SSE 终态快照后关闭
```

**恢复运行**：`POST /recover` 先 `POST /api/faults/reset`，再 `beginRun`（因已有 runs 自动为 `RECOVERY`）；逐项处理：`SUCCESS → SKIPPED_DONE`；`UNKNOWN/SUBMITTING → GET /api/records?businessKey=`，存在即回填原回执（不发起 POST），不存在才 `SUBMITTING` 重提；`FAILED → 直接重试`；`PENDING → 正常提交`。

**发票场景**：`PlaywrightInvoiceDriver` 登录后按页 `page.goto('/invoices?page=N', timeout 3500ms)` 读取行；对每份未完成发票用带会话 cookie 的 `context.request.get('/invoices/<no>/download')` 下载 PDF，校验 `%PDF-` 头、计算 SHA-256、落盘 `invoices/<no>.pdf`。恢复时先逐项校验已归档文件存在且 SHA-256 一致，通过则 `SKIPPED_DONE`；整页已无待处理项时直接跳过该页（不加载页面、不下载）。页面超时记录 `INVOICE_PAGE_TIMEOUT` 并中止。

## 5. 对账报告

由 `buildExcelReconciliationReport` / `buildInvoiceReconciliationReport` 纯函数计算，输入来自三个独立来源：原始输入（Excel 行 / 发票目录）、本地 `batch_items`、**实时**查询 mock portal 的 `/api/records` 或 `/api/downloads`。

| 字段 | Excel 含义 | 发票含义 |
|---|---|---|
| `input_count` | 输入行数（30） | 发票数（18） |
| `remote_written_count` | 远端至少有一条记录的 distinct business key 数 | 本地 SUCCESS + 有归档文件 + portal 下载计数 ≥1 的发票数 |
| `duplicate_count` | 远端同一 key 超出 1 条的数量 | 同一发票下载次数超出 1 的数量 |
| `missing_count` | 远端 0 条记录的输入 key 数 | 未成功归档/未下载/无文件的发票数 |
| `faults_injected` | 本批次 `fault_events` 数 | 同左（如 `INVOICE_PAGE_TIMEOUT`） |
| `reconciled_from_unknown` | 经 `RECONCILED_EXISTING` 找回的 distinct key 数 | 0（断点续跑走 `SKIPPED_DONE`） |
| `elapsed_ms` | 当前 run 墙钟耗时 | 同左 |
| `complete` | `missing=0 && duplicate=0 && written=input` | 同左 |

## 6. API 与 UI

| 路由 | 说明 |
|---|---|
| `POST /api/batches` | 校验输入、重置靶场并注入故障、建批次、`beginRun`、后台启动 runner，`202` |
| `GET /api/batches` / `[id]` | 列表 / 完整详情 |
| `POST /api/batches/[id]/recover` | 清故障、抢占批次、后台启动 `RECOVERY`，`202`；冲突 `409` |
| `GET /api/batches/[id]/stream` | SSE 全量快照流（300ms 间隔，终态关闭） |
| `GET /api/batches/[id]/result.xlsx` | 下载结果工作簿 |
| `GET /api/batches/[id]/artifacts/[...path]` | 证据文件（防穿越；DOM 以 `text/plain` 提供） |
| `GET /api/health` | 存活探针 |

页面：`/` Control room（两个场景卡 + 故障注入 + 最近批次）、`/batches` 全部批次、`/batches/[batchId]` 批次详情（状态横幅、统计、对账报告卡、明细表、运行历史、故障事件、失败证据、实时日志终端）。数据刷新由 SSE 驱动，恢复按钮触发 `POST /recover` 后重新订阅。

## 7. 运行与测试

```bash
npm run dev:portal   # :4010
npm run dev          # :3000
npm test             # L1 + L2（Vitest，27 项）
npm run test:e2e     # 构建 + L3（Playwright，3 项）
npm run benchmark    # 实测耗时 → docs/benchmark-result.json
```

E2E 启动方式见 `playwright.config.ts` 的 `webServer`：`scripts/start-portal.mjs`（重置并启动靶场）与 `scripts/start-e2e.mjs`（重置 ClickFlow E2E 库并启动 `next start -p 3100`）。

## 8. 阶段边界与后续

- 单进程后台执行 + 进程内 SSE 广播，适合单机演示；生产化需独立 worker、启动时 RUNNING 清理、共享事件总线。
- Mock portal 故障注入为内存态，重启即清空；会话同为内存 Map。
- 仅支持两个已收敛场景；不引入通用工作流 DSL。
