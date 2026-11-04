# Local SLM Agent

**Let Claude Code or Codex hand routine coding tasks to a small model on your own machine.**

[English](README.md) · [繁體中文](README.zh-TW.md)

![license](https://img.shields.io/badge/license-MIT-blue) ![platform](https://img.shields.io/badge/platform-macOS%20Apple%20Silicon-lightgrey) ![node](https://img.shields.io/badge/node-%E2%89%A520-green) ![runtime](https://img.shields.io/badge/runtime-Ollama-black)

Your cloud agent keeps planning and reviewing. The local model does the legwork: it finds the files, writes the change, runs the tests, reads the failures and tries again. You get back a diff and test results instead of a context window full of file contents.

```text
Claude Code / Codex ── objective, allowed paths, test command ──▶ Local SLM Agent
                                                                    │
                                     read → edit → test → fix       │  local model (Ollama),
                                     in a throwaway git worktree    │  sandboxed
                                                                    ▼
Claude Code / Codex ◀──────────── diff + test results + savings ────┘
```

## Why

Most tokens in an agentic coding session go to reading code and test output, not to deciding what to do. That reading is what this tool keeps local.

- **Fewer cloud tokens.** The cloud agent receives a compact diff and test summary, not the files and logs the worker went through. Each result reports how much context stayed local (see [Savings](#savings)).
- **Checked, not trusted.** A task only counts as done when your verification command passes. The worker's own claim is not enough.
- **Safe to run unattended.** The worker runs in a temporary git worktree, under the macOS sandbox. It cannot write outside the workspace or reach the network.

## Results

Three small tasks with hidden checks the model cannot edit, 3 runs each, on a 24 GB MacBook ([method and details](docs/benchmark.md)):

| model | passed | median steps |
|---|---|---|
| **Ornith 1.5 9B** (default) | **9 / 9** | 5 |
| Ornith 1.0 9B | 8 / 9 | 7 |
| the same suite before the agent fixes in 0.1 | 0 / 9 | — |

That last row is the point: with a small model, the harness matters as much as the model.

## Quick start

Requirements: macOS on Apple Silicon, Node 20+, Git, [Ollama](https://ollama.com). [ripgrep](https://github.com/BurntSushi/ripgrep) is optional.

```bash
git clone https://github.com/0xMarsLi/local-code-agent.git
cd local-code-agent
npm install && npm run build && npm link

local-slm-agent init     # picks a model for your RAM, pulls it, registers the MCP server
local-slm-agent doctor   # checks Ollama, the model, the sandbox and the integrations
```

Then, in Claude Code:

> Use the local agent to make `slugify` collapse repeated dashes. Only touch `src/slug.ts` and its test. Verify with `npm test -- slug`.

## How a task runs

1. Claude Code calls `delegate_implementation` with an objective, acceptance criteria, `allowedPaths` and `verificationCommands`.
2. A temporary git worktree is created from your working tree, including uncommitted changes. Installed dependencies (`node_modules`, `.venv`) are linked in, not copied.
3. The local model works inside it. It can read anything in the repo except secrets, but it can only edit `allowedPaths`.
4. The supervisor reruns your verification commands itself and checks every changed path against the policy.
5. You get back the diff, the test results and the savings estimate. The worktree is deleted. Your working tree is never touched until you apply the diff.

```typescript
delegate_implementation({
  objective: "Expired refresh tokens should return UnauthorizedError instead of creating a session",
  acceptanceCriteria: ["Expired token → UnauthorizedError", "Valid token still works", "Tests added"],
  allowedPaths: ["src/auth/", "tests/auth/"],
  verificationCommands: ["npm test -- auth"],
  implementationGuidance: ["Reuse the existing token expiry helper"],
})
```

Result statuses: `completed` (verification passed), `failed`, `timed_out`, `needs_cloud_agent` (the worker escalated: scope too large, a decision required, or missing context).

## What to delegate

Good fits have a clear objective, a defined scope and a command that proves it worked:

- implement a function following an existing pattern, add tests, fix a type error
- add validation, change a DTO or mapper, small API migrations, lint fixes
- bug fixes where the expected behaviour is known

Keep these for the cloud agent: open-ended debugging ("fix the login flow"), refactors, architecture decisions, security-sensitive changes without a plan, and anything spanning several repositories.

## Models

`init` picks the best model that fits your RAM. Switch with `local-slm-agent model use <id>`.

| id | vendor | size | RAM | SWE-bench Verified | notes |
|---|---|---|---|---|---|
| `ornith-1.5-9b` | DeepReinforce | 6.6 GB | 16 GB+ | 70.6% | **default**, 9/9 locally |
| `ornith-9b` | DeepReinforce | 5.6 GB | 16 GB+ | 69.4% | 8/9 locally, smallest |
| `gemma4-12b` | Google DeepMind | 8 GB | 16 GB+ | — | 8/9 locally, different vendor |
| `devstral-small-2-24b` | Mistral AI | 15 GB | 32 GB+ | 65.8% | |
| `qwen3.8-27b` | Alibaba Qwen | 18 GB | 32 GB+ | — (Pro 61.7%) | |
| `ornith-35b` | DeepReinforce | 22 GB | 32 GB+ | 75.6% | default at 32 GB+ |
| `qwen3.6-35b-a3b` | Alibaba Qwen | 24 GB | 32 GB+ | 73.4% | MoE, 3B active, fast |

Scores are vendor-published, except the local results noted. Each model runs with its vendor's recommended sampling. Run `npm run bench -- <ollama-model>` to test one on your machine.

## Savings

Every result includes an estimate of the cloud context it saved, and `local-slm-agent usage` totals it:

```text
Cloud context saved (estimate)
  Worker read/wrote:   3.2K tokens
  Returned to agent:   1.1K tokens
  Saved:               2.0K tokens  (64%)
```

That is a real task on this repo: Ornith 1.5 fixed an edge case in `formatTokens` and added a test, in 66 s and 5 steps. The resulting diff is in the git history. The worker read two files and ran the tests, and the cloud agent got back a 3.5 KB result.

"Worker read/wrote" is the file contents, search results and command output the local model consumed, plus what it generated. "Returned" is the result the cloud agent receives. The estimate assumes the cloud agent would have read about what the worker read. Savings grow with how much the worker has to read. On the tiny benchmark tasks (5-line files) they are close to zero, so delegate tasks that involve real reading and test runs.

## Safety

- **Isolation.** Every task runs in a temporary git worktree. The diff is computed by comparing a snapshot taken before the task with the final state, not from the model's own report.
- **OS sandbox.** Every command the worker or supervisor runs goes through macOS Seatbelt (`sandbox-exec`), the mechanism Codex CLI uses. Writes are limited to the workspace, temp dirs and dependency caches. Network is denied except loopback, and unix sockets (Docker, SSH agent) are denied too. `doctor` checks that it works. Set `security.allowNetworkCommands: true` if your tests need the network.
- **Path policy.** Reads cover the whole repo except `forbiddenPaths` and secrets (`.env`, keys, credentials). Writes are limited to `allowedPaths`. Search results from secret files are dropped.
- **Command policy.** Only test, lint and build runners can run: no shell metacharacters, no `npx`, no arguments that point outside the workspace.
- **Limits.** Iterations, duration, changed files, tokens per turn, and the context window are all bounded. When the conversation no longer fits, the task escalates instead of continuing with a truncated prompt.
- **Cleanup.** The worktree is removed in a `finally` block. After a crash, `doctor` or the next start recovers stale workspaces.

Known limitations: macOS only (without `sandbox-exec`, commands run unsandboxed with a warning). Symlinks and executable-bit-only changes are not part of the diff.

## CLI

```bash
local-slm-agent init                    # setup wizard (--yes for defaults)
local-slm-agent doctor                  # health check
local-slm-agent model list              # models, sizes, scores
local-slm-agent model use <id>          # switch model
local-slm-agent logs [--history]        # last task timeline / recent tasks
local-slm-agent usage [--project]       # tokens and savings, global or per repo
local-slm-agent integration add claude  # or: codex
local-slm-agent config set <key> <val>  # e.g. model.contextWindow 32768
```

Task logs live in `~/.local-slm-agent/logs/`: a readable timeline (`last-task.log`), the diff, and the full model dialogue per task (kept 7 days).

## Development

```bash
npm test             # unit + integration (no Ollama needed)
npm run test:ollama  # end-to-end against a real model
npm run bench -- ornith-1.5:9b 1.5 3
```

## What this is not

Not another full coding agent: no chat UI, no IDE, no multi-agent orchestration. It does one thing. It takes a clearly defined implementation task, does it locally, and returns a verified diff.

## License

MIT
