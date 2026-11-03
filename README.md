# Local SLM Agent

[English](README.md) · [繁體中文](README.zh-TW.md)

An MCP server that delegates clearly scoped implementation tasks to a local small language model.

Because asking a cloud model to find files, patch code, run tests, read the errors, and try again gets expensive surprisingly fast.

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

Your primary coding agent stays responsible for requirements, architecture, and review. The local worker figures out how to implement it, runs inside a temporary Git worktree, and returns a diff with verification results.

It is not a replacement for Claude Code or Codex.

It is the local worker they can hand the boring parts to.

---

## What it can handle

- Implement a function following an existing pattern
- Add unit tests
- Fix a clear type error
- Add validation
- Modify DTOs, schemas, or mappers
- Small API migrations
- Add logging or metrics
- Fix lint errors
- Simple bug fixes with clear expected behavior

What it should not handle:

- "Look at this repo and tell me what's wrong"
- "Fix the login flow"
- "Refactor this module"
- Architecture decisions
- Debugging without a clear root cause
- Security-sensitive changes without a concrete plan
- Tasks that span multiple repositories

The simple test:

> Does it have a clear objective, defined scope, verifiable acceptance criteria, and a way to check results? If yes, it's a good fit.

---

## Quick start

**Requirements:** macOS Apple Silicon · Node 20+ · Git · ripgrep · [Ollama](https://ollama.com)

```bash
npm install -g local-slm-agent
local-slm-agent init    # check Ollama, recommend and download model, register MCP
local-slm-agent doctor  # verify setup
```

`init` will check Ollama, recommend a model for your hardware, pull it, register the MCP server, and run a basic smoke test.

After setup, supported coding agents can delegate implementation tasks via MCP. Whether they actually do depends on their instructions — and how cooperative the model is feeling.

---

## How it works

1. Primary agent calls `delegate_implementation`
2. A temporary Git worktree is created from HEAD. Only tracked and untracked-non-ignored files (via `git ls-files -co --exclude-standard`) are copied — node_modules and other gitignored directories are excluded. The same file set is snapshotted as an immutable baseline.
3. Worker runs inside the isolated worktree: reads files, searches code, plans, patches, runs tests, iterates
4. Worker calls `finish_task` when criteria are met, or `escalate_task` if it cannot safely proceed
5. Supervisor validates all changed paths (compared against the baseline using directory tree comparison) against `allowedPaths`, `forbiddenPaths`, and sensitive file rules
6. Supervisor re-runs `verificationCommands` independently in the worktree, then validates changed paths again
7. Returns diff, verification results, and task log path
8. Temporary worktree is cleaned up regardless of outcome
9. Primary agent reviews the diff and decides whether to apply

The worker never touches your active working tree. The diff is determined by comparing the baseline snapshot to the final workspace state — not by git status or worker self-report.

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
  maxIterations?: number,           // default: 8
  workingDirectory?: string,
})
```

**Example:**

```typescript
delegate_implementation({
  objective:
    "When a refresh token is expired, the refresh endpoint should return UnauthorizedError instead of creating a new session",

  acceptanceCriteria: [
    "Expired refresh token returns UnauthorizedError",
    "Valid refresh token still creates a session",
    "Public response shape is unchanged",
    "Corresponding tests added"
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

**Result statuses:**

| Status | Meaning |
|--------|---------|
| `completed` | All acceptance criteria verified |
| `failed` | Worker encountered an unrecoverable error |
| `timed_out` | Iteration or time limit reached |
| `needs_cloud_agent` | Task requires architecture decisions, missing context, or is outside safe scope |

### `get_task_log`

```typescript
get_task_log({
  taskId?: string,
  section?: "summary" | "commands" | "diff" | "timeline" | "all"
})
```

Usually not needed — normal results come directly from `delegate_implementation`. Use this when the diff was truncated, tests failed unexpectedly, or you want to see exactly what the model did.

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

## Safety

- Each task runs inside a temporary Git worktree, isolated from your working tree
- Workspace copy uses `git ls-files` — node_modules and gitignored directories are never copied
- Changed files are detected by comparing the baseline snapshot to the final workspace state (directory tree comparison — handles spaces, unicode, and special characters correctly)
- All changed paths are validated against `allowedPaths`, `forbiddenPaths`, and sensitive file rules before and after verification commands run. Verification commands that write outside allowed paths or create sensitive files also cause `policy_violation`.
- `.env`, private keys, credentials, and other sensitive files are blocked by default
- Only permitted test, lint, and build commands can run: no shell metacharacters, no `npx`, and no arguments that point outside the workspace (`--output=/…`, `-o /…`, `../`)
- Every command (worker and supervisor) runs under the macOS sandbox (Seatbelt, via `sandbox-exec`). This is the real boundary, because running tests means running code the model wrote. File writes are limited to the workspace, temp dirs, and dependency caches. Network is denied except loopback (test servers still work), and unix sockets (Docker, SSH agent) are denied. Set `security.allowNetworkCommands: true` if your tests need the network. `doctor` checks that the sandbox works
- Installed dependencies (`node_modules`, `.venv`) are symlinked from your repo into the workspace, so `npm test` can find them. They are never copied, never part of the diff, and not writable from inside the sandbox
- Iteration, timeout, and changed-file limits enforced
- The conversation is kept inside the context window: the task is sent as a system message (Ollama never truncates those), large files are returned in line-aligned chunks with a `nextStartLine`, and older tool results are replaced by short stubs when the prompt nears the budget. If it still cannot fit, the task escalates with `scope_too_large` instead of continuing with a truncated prompt
- The memory guard's context cap (8K / 16K on low headroom) is sent as `num_ctx` on every request, so it actually applies
- Supervisor re-runs `verificationCommands` independently in the workspace after the worker finishes
- Worktree is cleaned up in a `finally` block — cleanup always runs regardless of failure, timeout, or panic. Cleanup failure adds a warning but does not change the primary status.
- Policy violations (outside `allowedPaths`, forbidden paths, sensitive files, traversal) result in `policy_violation` failure before any diff is returned
- MCP client cancellation stops the local task: the Ollama request is aborted, running subprocesses are terminated (SIGTERM, then SIGKILL after a grace period), and the workspace is cleaned up
- SIGINT/SIGTERM to the server process triggers graceful shutdown: active tasks are aborted, the workspace cleanup runs, and new tasks are rejected before the server closes
- SIGKILL or machine crash cannot run cleanup immediately. On next startup or `doctor`, any stale managed workspaces (identifiable by metadata files and a dead owning PID older than 10 minutes) are automatically recovered

**Known limitations:** Symlinks are excluded from the sandbox inventory and diff — the worker cannot create or modify symlinks. Executable-bit-only changes are not detected (content identity is used for comparison). These are intentional MVP scope decisions.

Local model inference runs through the configured Ollama endpoint. If you are using a local Ollama instance, the worker loop stays on your machine. Your primary coding agent (Claude Code, Codex, etc.) may still send task inputs and results to their own providers.

---

## What this is not

Local SLM Agent is not trying to become another full coding agent.

No chat interface, no IDE, no browser, no multi-agent orchestration. It does one thing:

> Accept a clearly defined implementation task, execute it locally, return a patch and test results.

Cloud models keep doing what they're good at. Routine implementation work stays on your machine.

Because tokens are expensive.

---

## License

MIT
