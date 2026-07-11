# Local Code Agent

An MCP server that delegates bounded coding tasks to on-device models, saving cloud tokens on the loops that need them most.

```
AI agent  ──── delegate_implementation ────►  local model
               (MCP)                          read → patch → test → repeat
          ◄──────────── diff + evidence ───────────
```

Your AI agent (Claude Code, Codex, Cursor, or any MCP client) stays in charge of planning and review. The local model handles the implementation loop — reading files, applying patches, running tests, iterating — entirely on your machine.

---

## Quick start

**Requirements:** macOS Apple Silicon · Node 20+ · [Ollama](https://ollama.com)

```bash
npm install -g local-slm-agent
local-slm-agent init     # download model, register MCP, install delegation instructions
local-slm-agent doctor   # verify setup
```

After `init`, your AI agent delegates implementation tasks automatically.

---

## How delegation works

1. Agent calls `delegate_implementation` with a task, plan, and acceptance criteria
2. Local worker loop runs on-device using 8 tools:
   `read_file` · `search_code` · `list_files` · `apply_patch` · `write_file` · `run_command` · `get_git_status` · `get_git_diff`
3. Iterates until criteria are met or the iteration limit is reached
4. Returns a compact diff, command output, and task log path
5. Agent reviews and commits

Nothing leaves your machine during the worker loop.

---

## MCP tools

### `delegate_implementation`

```typescript
delegate_implementation({
  task: string,
  plan: string[],
  acceptanceCriteria: string[],
  verificationCommands?: string[],  // e.g. ["npm test", "npx tsc --noEmit"]
  allowedPaths?: string[],
  maxIterations?: number,           // default: 8
  workingDirectory?: string,
})
```

### `get_task_log`

Fetch logs from a past task when the diff was truncated or tests failed.

```typescript
get_task_log({
  section: "summary" | "commands" | "diff" | "timeline" | "all",
  taskId?: string,  // omit for most recent task
})
```

---

## Supported models

| Model | Size | SWE-bench Verified | RAM |
|-------|------|--------------------|-----|
| `ornith:9b` (default) | 5.6 GB | 69.4% | 16 GB+ |
| `ornith:35b` | 22 GB | 75.6% | 32 GB+ |

```bash
local-slm-agent model use ornith:35b
local-slm-agent model list
```

`init` automatically selects the best model for your hardware.

---

## CLI

```bash
local-slm-agent init                     # setup wizard
local-slm-agent doctor                   # system health check
local-slm-agent logs                     # last task timeline (current repo)
local-slm-agent logs --history           # recent task list
local-slm-agent usage                    # global token + task stats
local-slm-agent usage --project          # per-task history (current repo)
local-slm-agent model list               # available models
local-slm-agent model use <model>        # switch model
local-slm-agent integration add claude   # register with Claude Code
local-slm-agent integration add codex    # register with Codex
```

---

## Task logs

Stored per-repository under `~/.local-slm-agent/logs/`:

| File | Contents | Retention |
|------|----------|-----------|
| `last-task.log` | Human-readable timeline | Overwritten each run |
| `last-task.diff` | Git diff | Overwritten each run |
| `tasks/<id>.json` | Full model dialogue + events | 7 days |
| `tasks.jsonl` | Per-task summaries | 90 days |
| `global/usage.jsonl` | Token usage across all repos | Permanent |

---

## Security

- Worker cannot access files outside the repository root
- Sensitive files (`.env`, private keys) blocked by default
- Only test/lint/build commands allowed; shell metacharacters rejected
- No network access from worker commands
- All file changes tracked and rolled back on error

---

## License

MIT
