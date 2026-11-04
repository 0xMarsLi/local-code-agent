# Local SLM Agent

**讓 Claude Code 或 Codex 把例行的寫程式工作，交給你電腦上的小模型去做。**

[English](README.md) · [繁體中文](README.zh-TW.md)

![license](https://img.shields.io/badge/license-MIT-blue) ![platform](https://img.shields.io/badge/platform-macOS%20Apple%20Silicon-lightgrey) ![node](https://img.shields.io/badge/node-%E2%89%A520-green) ![runtime](https://img.shields.io/badge/runtime-Ollama-black)

規劃和審查還是交給雲端 agent，跑腿的事交給本機模型：找檔案、改程式、跑測試、看錯誤、再修一次。最後回給雲端 agent 的是一份 diff 和測試結果，而不是塞滿檔案內容的 context。

```text
Claude Code / Codex ── 目標、可修改的路徑、測試指令 ──▶ Local SLM Agent
                                                          │
                              讀 → 改 → 測 → 修            │  本機模型（Ollama），
                              在用完即刪的 git worktree 裡  │  在沙盒中執行
                                                          ▼
Claude Code / Codex ◀────── diff ＋ 測試結果 ＋ 省下的量 ────┘
```

## 為什麼

agent 寫程式時，大部分 token 花在「讀」：讀程式碼、讀測試輸出，而不是花在「決定怎麼做」。這個工具把「讀」留在本機。

- **少用雲端 token**：雲端 agent 收到的是精簡的 diff 和測試摘要，不是小模型讀過的所有檔案和 log。每次結果都會回報有多少內容留在本機（見[省下的量](#省下的量)）。
- **用測試驗收，不信模型自己說**：只有你給的驗證指令通過，任務才算完成。
- **放著跑也安全**：小模型在暫時的 git worktree 裡工作，並受 macOS 沙盒限制，寫不到 workspace 以外的地方，也連不上網路。

## 實測結果

3 道小考題，答案由模型改不到的隱藏測試判定，每題跑 3 次，在 24 GB 的 MacBook 上測（[方法與細節](docs/benchmark.md)）：

| 模型 | 通過 | 中位步數 |
|---|---|---|
| **Ornith 1.5 9B**（預設） | **9 / 9** | 5 |
| Ornith 1.0 9B | 8 / 9 | 7 |
| 同一組題目，0.1 版的 agent 修正前 | 0 / 9 | — |

最後一列才是重點：用小模型時，外圍的工具（harness）跟模型本身一樣重要。

## 快速開始

需求：Apple Silicon 的 macOS、Node 20 以上、Git、[Ollama](https://ollama.com)。[ripgrep](https://github.com/BurntSushi/ripgrep) 可裝可不裝。

```bash
git clone https://github.com/0xMarsLi/local-code-agent.git
cd local-code-agent
npm install && npm run build && npm link

local-slm-agent init     # 依記憶體選模型、下載、註冊 MCP server
local-slm-agent doctor   # 檢查 Ollama、模型、沙盒與整合
```

接著在 Claude Code 裡說：

> 用 local agent 讓 `slugify` 把連續的 dash 合併成一個。只能改 `src/slug.ts` 和它的測試，用 `npm test -- slug` 驗證。

## 一個任務怎麼跑

1. Claude Code 呼叫 `delegate_implementation`，帶上目標、驗收標準、`allowedPaths`（可修改的路徑）和 `verificationCommands`（驗證指令）。
2. 從你目前的工作目錄（含還沒 commit 的修改）建一個暫時的 git worktree。已安裝的相依套件（`node_modules`、`.venv`）用連結接進去，不複製。
3. 本機模型在裡面工作：整個 repo 都能讀（密碼、金鑰類檔案除外），但只能改 `allowedPaths`。
4. supervisor 自己重跑一次驗證指令，並檢查每個被改動的路徑是否符合規則。
5. 回傳 diff、測試結果和省下的量，然後刪掉 worktree。你的工作目錄在你套用 diff 之前完全不會被動到。

```typescript
delegate_implementation({
  objective: "refresh token 過期時應回傳 UnauthorizedError，而不是建立新 session",
  acceptanceCriteria: ["過期 token → UnauthorizedError", "有效 token 照常運作", "補上測試"],
  allowedPaths: ["src/auth/", "tests/auth/"],
  verificationCommands: ["npm test -- auth"],
  implementationGuidance: ["沿用既有的 token 過期判斷函式"],
})
```

回傳狀態：`completed`（驗證通過）、`failed`、`timed_out`、`needs_cloud_agent`（小模型主動交回：範圍太大、需要做決策，或缺少資訊）。

## 適合交給它的工作

適合的任務有明確目標、範圍清楚，而且有指令可以證明做對了：

- 照現有寫法實作函式、補測試、修型別錯誤
- 加驗證、改 DTO 或 mapper、小型 API 遷移、修 lint
- 預期行為清楚的 bug

這些還是留給雲端 agent：沒有明確方向的除錯（「修好登入流程」）、重構、架構決策、沒有具體計畫的安全相關修改，以及跨多個 repo 的工作。

## 模型

`init` 會挑記憶體放得下的最佳模型。切換用 `local-slm-agent model use <id>`。

| id | 開發者 | 大小 | 記憶體 | SWE-bench Verified | 備註 |
|---|---|---|---|---|---|
| `ornith-1.5-9b` | DeepReinforce | 6.6 GB | 16 GB+ | 70.6% | **預設**，本機實測 9/9 |
| `ornith-9b` | DeepReinforce | 5.6 GB | 16 GB+ | 69.4% | 本機實測 8/9，最小 |
| `gemma4-12b` | Google DeepMind | 8 GB | 16 GB+ | — | 本機實測 8/9，另一家選擇 |
| `devstral-small-2-24b` | Mistral AI | 15 GB | 32 GB+ | 65.8% | |
| `qwen3.8-27b` | Alibaba Qwen | 18 GB | 32 GB+ | —（Pro 61.7%） | |
| `ornith-35b` | DeepReinforce | 22 GB | 32 GB+ | 75.6% | 32 GB 以上的預設 |
| `qwen3.6-35b-a3b` | Alibaba Qwen | 24 GB | 32 GB+ | 73.4% | MoE，每次只動用 3B，速度快 |

分數是各開發者公布的數字，標明「本機實測」的除外。每個模型都使用開發者建議的取樣參數。想在自己電腦上測某個模型，跑 `npm run bench -- <ollama 模型名稱>`。

## 省下的量

每次結果都會附上「省下多少雲端 context」的估計，`local-slm-agent usage` 會加總：

```text
Cloud context saved (estimate)
  Worker read/wrote:   3.2K tokens
  Returned to agent:   1.1K tokens
  Saved:               2.0K tokens  (64%)
```

這是在本專案上的一個真實任務：Ornith 1.5 修了 `formatTokens` 的一個邊界錯誤並補上測試，花 66 秒、5 步，產出的 diff 在 git 歷史裡。小模型讀了兩個檔案、跑了測試，雲端 agent 只收到 3.5 KB 的結果。

「Worker read/wrote」是小模型讀進來的檔案內容、搜尋結果、指令輸出，加上它產生的內容；「Returned」是雲端 agent 實際收到的結果。這個估計假設雲端 agent 自己做的話，也會讀差不多的東西。小模型要讀的越多，省得越多；像考題那種只有 5 行的小檔案，幾乎省不到什麼。所以適合交出去的，是需要實際讀程式、跑測試的任務。

## 安全性

- **隔離**：每個任務都在暫時的 git worktree 裡執行。diff 是比對「任務開始前的快照」和「結束時的狀態」算出來的，不採信模型自己的回報。
- **作業系統沙盒**：小模型和 supervisor 執行的每個指令都經過 macOS Seatbelt（`sandbox-exec`），和 Codex CLI 用的是同一套機制。寫入只限 workspace、暫存目錄和相依套件的 cache；網路一律禁止，只開放 loopback；unix socket（Docker、SSH agent）也禁止。`doctor` 會實際檢查沙盒是否可用。測試需要網路的話，設定 `security.allowNetworkCommands: true`。
- **路徑規則**：整個 repo 都能讀，`forbiddenPaths` 和機密檔（`.env`、金鑰、憑證）除外；只能改 `allowedPaths`。搜尋結果裡來自機密檔的內容會被濾掉。
- **指令規則**：只能跑測試、lint、build 類工具；不允許 shell 特殊字元、不允許 `npx`、不允許指向 workspace 以外的參數。
- **上限**：步數、時間、改動檔案數、每輪輸出長度和 context 大小都有上限。對話放不下時會主動交回，不會帶著被截斷的內容繼續做。
- **清理**：worktree 在 `finally` 裡刪除。萬一程式當掉，`doctor` 或下次啟動會清掉殘留的 workspace。

已知限制：只支援 macOS（沒有 `sandbox-exec` 時指令會在沒有隔離的情況下執行，並顯示警告）。symlink 和只改執行權限的變更不會出現在 diff 裡。

## CLI

```bash
local-slm-agent init                    # 設定精靈（--yes 使用預設值）
local-slm-agent doctor                  # 健康檢查
local-slm-agent model list              # 模型、大小、分數
local-slm-agent model use <id>          # 切換模型
local-slm-agent logs [--history]        # 上一個任務的時間軸／最近的任務
local-slm-agent usage [--project]       # token 用量與省下的量（全部或單一 repo）
local-slm-agent integration add claude  # 或 codex
local-slm-agent config set <key> <val>  # 例如 model.contextWindow 32768
```

任務記錄存在 `~/.local-slm-agent/logs/`：易讀的時間軸（`last-task.log`）、diff，以及每個任務完整的模型對話（保留 7 天）。

## 開發

```bash
npm test             # 單元＋整合測試（不需要 Ollama）
npm run test:ollama  # 用真的模型跑端到端測試
npm run bench -- ornith-1.5:9b 1.5 3
```

## 它不是什麼

它不是另一個完整的 coding agent：沒有聊天介面、沒有 IDE、沒有多 agent 協作。它只做一件事：接下一個定義清楚的實作任務，在本機做完，交回一份驗證過的 diff。

## 授權

MIT
