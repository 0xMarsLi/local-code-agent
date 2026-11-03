# Local SLM Agent

[English](README.md) · [繁體中文](README.zh-TW.md)

一個 MCP server，把範圍明確的實作任務交給本地端小型語言模型執行。

因為每次找檔案、改程式、跑測試、看錯誤，再叫雲端大模型重來一次，token 真的很貴。

```text
Claude Code / Codex
        │
        │ objective + scope + acceptance criteria
        ▼
 Local SLM Agent
 read → search → plan → patch → test → iterate
        │
        │ diff + verification results
        ▼
 primary agent reviews
```

Claude Code、Codex 或其他 MCP client 還是負責理解需求、做重要決策和最後 review。

Local SLM Agent 負責在你的機器上：

* 找相關程式碼
* 自己規劃具體實作方式
* 修改指定範圍內的檔案
* 執行測試、lint 或 type-check
* 根據錯誤有限次修正
* 回傳 diff 和驗證結果

它不是另一套 Claude Code。

它比較像是 Claude Code 交代事情後，在本地幫忙把實作做完的 worker。

---

## 適合交給它的任務

* 根據既有 pattern 實作 function
* 新增 unit tests
* 修正明確的 type error
* DTO、schema、mapper 修改
* 加入 validation
* 小型 API migration
* 加 logging 或 metrics
* 修正 lint 問題
* 有明確預期行為的簡單 bug fix

不適合：

* 「幫我看看這個 repo」
* 「修好登入」
* 「重構一下」
* 架構設計
* 不知道 root cause 的 debugging
* 資安敏感修改（沒有具體方案）
* 跨 repository 的大型任務

簡單判斷：

> 四個問題都有答案才適合：要達成什麼？可以改哪裡？什麼叫完成？怎麼驗證？

---

## Quick start

**Requirements:** macOS Apple Silicon · Node 20+ · Git · ripgrep · [Ollama](https://ollama.com)

```bash
npm install -g local-slm-agent
local-slm-agent init    # 檢查 Ollama、推薦並下載模型、註冊 MCP
local-slm-agent doctor  # 確認設定正常
```

`init` 會：

1. 檢查 Ollama
2. 依硬體推薦並下載模型
3. 註冊 MCP server
4. 安裝 delegation instructions
5. 執行基本測試

安裝完成後，支援的 coding agent 就可以透過 MCP 委派適合的 implementation task。

實際是否呼叫，仍取決於 host agent 和它收到的 instructions。AI 有時候很聽話，有時候也只是看起來有在聽。

---

## How it works

1. Primary agent 呼叫 `delegate_implementation`
2. 從 HEAD 建立暫時的 Git worktree。只複製 tracked 和 untracked-non-ignored 的檔案（透過 `git ls-files -co --exclude-standard`）——node_modules 和其他 gitignored 目錄不會被複製。同一份檔案集也會被快照為不可變的 baseline。
3. Worker 在隔離的 worktree 內讀檔、搜尋、自行規劃、修改、測試、迭代
4. Worker 達成條件後呼叫 `finish_task`；若無法安全完成則呼叫 `escalate_task`
5. Supervisor 將所有變更路徑（透過比較 baseline snapshot 與最終 workspace 的目錄樹得出）驗證是否符合 `allowedPaths`、`forbiddenPaths` 及 sensitive file 規則
6. Supervisor 在 worktree 中獨立重新執行 `verificationCommands`，再次驗證變更路徑
7. 回傳 diff、測試結果和 task log path
8. 無論結果如何，暫時 worktree 一律清理
9. Primary agent review diff 後決定是否採用

Worker 不會直接修改你目前正在工作的 working tree。diff 是透過比較 baseline snapshot 與最終 workspace 狀態產生的，不依賴 git status 或 worker 自行回報。

---

## MCP tools

### `delegate_implementation`

```typescript
delegate_implementation({
  objective: string,
  acceptanceCriteria: string[],
  allowedPaths: string[],
  verificationCommands: string[],
  implementationGuidance?: string[],
  maxIterations?: number,           // 預設：8
  workingDirectory?: string,
})
```

**範例：**

```typescript
delegate_implementation({
  objective:
    "Refresh token 過期時，refresh endpoint 應回傳 UnauthorizedError，而不是建立新 session",

  acceptanceCriteria: [
    "過期 refresh token 回傳 UnauthorizedError",
    "有效 refresh token 仍可建立 session",
    "public response shape 不變",
    "新增對應測試"
  ],

  allowedPaths: [
    "src/auth/**",
    "tests/auth/**"
  ],

  verificationCommands: [
    "npm test -- auth"
  ],

  implementationGuidance: [
    "Reuse the existing token expiry helper",
    "Do not add a dependency"
  ]
})
```

**Result statuses：**

| Status | 意義 |
|--------|------|
| `completed` | 所有 acceptance criteria 已驗證通過 |
| `failed` | Worker 遇到無法恢復的錯誤 |
| `timed_out` | 達到 iteration 或時間限制 |
| `needs_cloud_agent` | 任務需要架構決策、缺少必要 context，或超出安全邊界 |

### `get_task_log`

```typescript
get_task_log({
  taskId?: string,
  section?: "summary" | "commands" | "diff" | "timeline" | "all"
})
```

通常不需要讀完整 log。

主要是在 diff 被截斷、測試失敗，或想知道模型到底剛剛在忙什麼時使用。

---

## Supported models

| Model | Size | SWE-bench Verified | RAM |
|-------|------|--------------------|-----|
| `ornith-1.5:9b` (default) | 6.6 GB | 70.6% | 16 GB+ |
| `ornith:9b` | 5.6 GB | 69.4% | 16 GB+ |
| `ornith:35b` | 22 GB | 75.6% | 32 GB+ |

```bash
local-slm-agent model use ornith-35b   # model ids: ornith-1.5-9b, ornith-9b, ornith-35b
local-slm-agent model list
```

`init` 會自動依硬體選擇最適合的模型。

---

## CLI

```bash
local-slm-agent init                     # setup wizard
local-slm-agent doctor                   # system health check
local-slm-agent logs                     # 當前 repo 最近一次 task log
local-slm-agent logs --history           # 最近 task 列表
local-slm-agent usage                    # global token + task 統計
local-slm-agent usage --project          # 當前 repo 的 task 歷史
local-slm-agent model list               # 可用模型
local-slm-agent model use <model>        # 切換模型
local-slm-agent integration add claude   # 註冊至 Claude Code
local-slm-agent integration add codex    # 註冊至 Codex
```

---

## Task logs

存放於 `~/.local-slm-agent/logs/`，依 repo 分類：

| 檔案 | 內容 | 保留期限 |
|------|------|----------|
| `last-task.log` | 人類可讀 timeline | 每次覆蓋 |
| `last-task.diff` | Git diff | 每次覆蓋 |
| `tasks/<id>.json` | 完整 model dialogue + events | 7 天 |
| `tasks.jsonl` | 每次 task 摘要 | 90 天 |
| `global/usage.jsonl` | 跨所有 repo 的 token 用量 | 永久 |

---

## Safety

* 每個 task 在暫時 Git worktree 中執行，不直接修改 active working tree
* Workspace 複製使用 `git ls-files`——node_modules 和 gitignored 目錄從不被複製
* 變更檔案清單透過比較 baseline snapshot 與最終 workspace 的目錄樹得出（不解析 diff header——可正確處理路徑中的空格、unicode 和特殊字元）
* 所有變更路徑在執行 verification commands 前後都會驗證是否符合 `allowedPaths`、`forbiddenPaths` 及 sensitive file 規則。Verification commands 若寫入 allowed path 以外的檔案或建立 sensitive file，同樣觸發 `policy_violation`。
* `.env`、private key 和 credentials 預設封鎖
* 只有允許的 test、lint、build command 可以執行：不允許 shell metacharacter、不允許 `npx`，也不允許指向 workspace 以外的參數（`--output=/…`、`-o /…`、`../`）
* 所有指令（worker 與 supervisor）都在 macOS sandbox（Seatbelt，透過 `sandbox-exec`）中執行。這才是真正的邊界，因為跑測試就是在執行模型寫的程式碼。寫入只限 workspace、暫存目錄與相依套件的 cache；網路一律禁止，只開放 loopback（測試用的本機 server 照常可用）；unix socket（Docker、SSH agent）也禁止。測試需要網路時設 `security.allowNetworkCommands: true`。`doctor` 會實際檢查 sandbox 是否可用
* 已安裝的相依套件（`node_modules`、`.venv`）會從你的 repo 以 symlink 接到 workspace，`npm test` 才找得到；不會被複製、不進 diff，在 sandbox 內也無法寫入
* Iteration、timeout 和 changed-file 數量限制
* 對話維持在 context window 內：任務以 system message 送出（Ollama 截斷時一定保留），大檔案以整行為界分段回傳並附 `nextStartLine`，prompt 接近預算時把較早的工具結果換成短的提示。仍然放不下時以 `scope_too_large` escalate，而不是帶著被截斷的 prompt 繼續做
* Memory guard 的 context 上限（記憶體不足時的 8K / 16K）每次都以 `num_ctx` 送出，實際生效
* Supervisor 在 worker 完成後於 workspace 中獨立重新執行 `verificationCommands`
* Cleanup 在 `finally` block 中執行——無論失敗、timeout 或例外，一律清理。Cleanup 失敗只加入 warning，不改變主要 status。
* Policy violation（超出 `allowedPaths`、forbidden path、sensitive file、traversal）會在回傳 diff 前以 `policy_violation` 結束任務
* MCP client 取消任務時，本地 task 也會停止：Ollama request 被中止，執行中的 subprocess 被終止（SIGTERM，grace period 後升級為 SIGKILL），workspace 被清理
* Server process 收到 SIGINT/SIGTERM 時進行 graceful shutdown：active task 被中止、workspace cleanup 執行、server 關閉前拒絕新 task
* SIGKILL 或機器當機無法即時執行 cleanup。下次啟動或執行 `doctor` 時，會自動回收有 metadata 且 owner PID 已不存在超過 10 分鐘的 stale managed workspace

**已知限制：** Symlink 被排除在 sandbox inventory 和 diff 之外——worker 無法建立或修改 symlink。Executable-bit-only change 不會被偵測（比較使用內容本身）。這些是刻意的 MVP 範圍決定。

本地模型推論透過設定的 Ollama endpoint 執行。若使用本地 Ollama，worker loop 留在本機；Claude Code、Codex 等 primary agent 仍可能將任務或回傳結果送到它們自己的 provider。

---

## What this project is not

Local SLM Agent 不打算變成另一套完整 coding agent。

不做聊天室、不做 IDE、不做 browser、不做 multi-agent 宇宙，也暫時不打算幫你重新設計整間公司的 architecture。

它只專心做一件事：

> 接住已經講清楚的 implementation task，在本地把 patch 和測試結果交回來。

雲端大模型繼續做它擅長的事情。

雜事盡量留給本地模型。

因為 token 很貴。

---

## License

MIT
