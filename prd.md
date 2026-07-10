# Local Code Agent — MVP Product Requirements Document

- **Status:** Draft for implementation
- **Version:** 0.1.0
- **Last updated:** 2026-07-11
- **Primary platform:** macOS on Apple Silicon
- **Implementation language:** TypeScript
- **Runtime:** Node.js 20+

---

## 1. Executive Summary

Local Code Agent is a local implementation agent for coding workflows.

It does not replace Claude Code, Codex CLI, or other frontier-model coding agents. The main coding agent remains responsible for understanding requirements, making architecture decisions, producing an implementation plan, and reviewing the final result.

Local Code Agent receives a bounded implementation task through MCP, then uses a local small language model to:

1. Search the repository.
2. Read relevant files.
3. Implement the planned changes.
4. Run permitted verification commands.
5. Fix failures within a bounded iteration limit.
6. Return a structured result containing the diff and verification evidence.

Core positioning:

> Plan with frontier models. Implement with local models.

Initial supported local models:

- Ornith 1.0 9B
- Qwen 9B-class coding-capable model

Initial supported coding-agent clients:

- Claude Code
- Codex CLI

Initial local inference runtime:

- Ollama

---

## 2. Problem Statement

Frontier coding models are strong at requirements analysis, planning, architecture decisions, and review. However, a large portion of their runtime can be spent on lower-level execution after a plan is already clear:

- Locating files.
- Following existing project patterns.
- Implementing explicit changes.
- Adding tests.
- Running lint, typecheck, test, and build commands.
- Reading failures and applying mechanical fixes.

When these loops run entirely through a cloud model, repository content, tool output, intermediate failures, and repeated corrections contribute to cloud-model token usage.

Developers can already combine local models, Ollama, and MCP manually, but the setup is fragmented. They must decide:

- Which local model to use.
- Which quantization and context size fit their machine.
- How to install and configure Ollama.
- How to register an MCP server in Claude Code or Codex.
- How to instruct the main agent when to delegate.
- How to constrain local filesystem and shell access.
- How to return concise, reviewable implementation evidence.

Local Code Agent packages this into a guided installation and a purpose-built implementation worker.

---

## 3. Product Goals

### 3.1 Primary Goal

Allow a frontier-model coding agent to delegate a clear, bounded implementation task to a local model without switching the main agent away from its current cloud provider.

Example:

```text
Claude Code on Bedrock
  -> produces implementation plan
  -> calls Local Code Agent through MCP
  -> Local Code Agent uses Ollama and a local 9B model
  -> Local Code Agent searches, edits, and verifies locally
  -> Claude reviews the returned diff and evidence
```

### 3.2 MVP Goals

The MVP must:

1. Install through a single CLI entry point.
2. Detect the user's machine and recommend a safe local-model profile.
3. Support Ornith 9B and Qwen 9B-class models.
4. Support Claude Code and Codex CLI.
5. Register the Local Code Agent MCP server for selected clients.
6. Add removable delegation instructions to selected clients.
7. Expose one focused MCP tool: `delegate_implementation`.
8. Search, read, edit, and run safe verification commands locally.
9. Return a structured implementation result.
10. Never change the main coding agent's cloud provider configuration.

### 3.3 Product Hypothesis

For bounded implementation tasks that require repository search, edits, and one or more verification loops, Local Code Agent can reduce cloud-model implementation-loop usage while preserving the cloud model for planning and final review.

This is a hypothesis to validate, not a marketing claim for the MVP.

---

## 4. Non-Goals

The MVP will not:

- Replace Claude Code, Codex CLI, or a general coding agent.
- Perform product requirement interviews.
- Make architecture decisions.
- Resolve highly ambiguous tasks.
- Perform autonomous long-running development without review.
- Route dynamically among cloud providers.
- Run multiple local models in parallel.
- Support a distributed or remote worker.
- Automatically commit, push, or open pull requests.
- Provide a team administration dashboard.
- Provide enterprise policy management.
- Guarantee a specific cloud-token reduction.
- Fully support Windows or Linux in the first release.
- Execute arbitrary shell commands requested by the local model.

---

## 5. Target Users

### Primary Persona

A software engineer who:

- Uses Claude Code or Codex CLI.
- Uses a cloud frontier model for planning and review.
- Owns an Apple Silicon Mac with at least 16 GB unified memory.
- Wants to use local compute for explicit implementation work.
- Is comfortable reviewing diffs and test results.

### Initial Hardware Target

- macOS
- Apple Silicon
- 16 GB, 24 GB, 32 GB, or 48 GB+ unified memory

The recommended MVP experience targets 24 GB and above. A 16 GB machine is supported with conservative limits.

---

## 6. Core User Experience

### 6.1 Installation

Primary entry point:

```bash
npx local-code-agent init
```

Optional global installation:

```bash
npm install -g local-code-agent
local-code-agent init
```

### 6.2 Setup Wizard

Example:

```text
Local Code Agent Setup

Detected system
  OS: macOS 15.x
  Architecture: arm64
  Chip: Apple M4 Pro
  Unified memory: 24 GB
  Available memory: 16.8 GB
  Free disk space: 181 GB

Local runtime
  Ollama: not installed

Select a local model
  ● Ornith 9B — specialized implementation worker
  ○ Qwen 9B — more general and multilingual

Select coding agents to configure
  ◉ Claude Code
  ◉ Codex CLI

Install delegation instructions
  ● Yes, recommended
  ○ Register MCP only

Recommended profile
  Quantization: Q4
  Context window: 32K
  Parallel tasks: 1
  Max worker iterations: 8

Continue? Yes
```

### 6.3 Setup Output

```text
✓ Ollama installed or detected
✓ Ollama service available
✓ ornith:9b downloaded
✓ Local Code Agent profile created
✓ Claude Code MCP registered
✓ Codex MCP registered
✓ Claude Code instructions installed
✓ Codex instructions installed
✓ Local inference health check passed
✓ MCP tool health check passed

Local Code Agent is ready.
```

### 6.4 Normal Use

The user continues to start the original coding client normally:

```bash
claude
```

or:

```bash
codex
```

The user does not switch Claude Code away from Bedrock and does not point Codex at Ollama.

A typical prompt:

```text
Analyze and plan this change first. Once the implementation plan and
acceptance criteria are clear, delegate the implementation to Local Code Agent.
Review the returned diff and verification results before finishing.
```

### 6.5 Intended Execution Flow

```text
1. Main agent understands the request.
2. Main agent inspects only enough code to produce a reliable plan.
3. Main agent defines objective acceptance criteria.
4. Main agent calls delegate_implementation.
5. Local Code Agent validates the request and repository boundary.
6. Local Code Agent starts a bounded local coding loop.
7. The local model searches and reads relevant files.
8. The local model proposes and applies edits.
9. Local Code Agent runs permitted verification commands.
10. The local model fixes failures within the iteration limit.
11. Local Code Agent returns a structured result and compact diff.
12. Main agent reviews the result.
13. Main agent accepts, delegates a correction, or completes the task itself.
```

---

## 7. Product Naming

- **Product:** Local Code Agent
- **npm package:** `local-code-agent` or a scoped package if the unscoped name is unavailable
- **CLI command:** `local-code-agent`
- **MCP server name:** `local-code-agent`
- **Primary MCP tool:** `delegate_implementation`
- **Internal role name:** implementation worker

Public description:

> A local implementation agent for Claude Code, Codex, and other MCP clients.

The word “subagent” should not be used as the core product name because Local Code Agent is not a native Claude Code or Codex subagent. It is an MCP-backed local worker.

---

## 8. System Architecture

```text
┌───────────────────────────┐
│ Claude Code / Codex CLI   │
│ Main planning agent       │
└─────────────┬─────────────┘
              │ MCP stdio
              ▼
┌───────────────────────────┐
│ Local Code Agent MCP Server    │
│ TypeScript / Node.js      │
├───────────────────────────┤
│ Input validation          │
│ Repository sandbox        │
│ Worker orchestration      │
│ Tool execution            │
│ Result compaction         │
└─────────────┬─────────────┘
              │ Ollama HTTP API
              ▼
┌───────────────────────────┐
│ Ollama                    │
│ Ornith 9B / Qwen 9B       │
└───────────────────────────┘
```

### 8.1 Technical Stack

- TypeScript
- Node.js 20+
- Official MCP TypeScript SDK
- Zod
- Ollama HTTP API
- `execa` for controlled command execution
- Native Git CLI for status and diff
- `fast-glob` for bounded file discovery
- `ignore` for `.gitignore` handling
- `picocolors` or equivalent for CLI output
- `prompts`, `@clack/prompts`, or equivalent for setup wizard
- Vitest

### 8.2 MCP Transport

MVP transport:

```text
stdio
```

The MCP client launches Local Code Agent as a subprocess. The MCP process must never write logs to stdout because stdout carries JSON-RPC messages. Operational logs must go to stderr or a log file.

### 8.3 Ollama Communication

Local Code Agent communicates directly with the local Ollama API. It does not expose Ollama directly to Claude Code or Codex.

The worker must support:

- Chat completions.
- Tool calling.
- Streaming or non-streaming execution.
- Model usage and duration metrics returned by Ollama.
- A configurable context window through a generated Ollama model profile or request/runtime configuration.

---

## 9. Supported Models

### 9.1 Model Registry

Local Code Agent maintains an internal model registry rather than hard-coding model behavior throughout the codebase.

```ts
export interface SupportedModel {
  id: string;
  displayName: string;
  ollamaModel: string;
  category: "specialized-coding" | "general-coding";
  minMemoryGb: number;
  recommendedMemoryGb: number;
  supportsTools: boolean;
  defaultTemperature: number;
  recommendedContexts: number[];
  promptProfile: string;
}
```

### 9.2 Initial Models

#### Ornith 9B

Role:

- Default specialized implementation worker.
- Preferred for bounded repository-level implementation and verification loops.

Registry alias:

```text
ornith
```

#### Qwen 9B

Role:

- Alternative implementation worker.
- Preferred when multilingual instructions or more general behavior are desired.

Registry alias:

```text
qwen
```

The exact Ollama tag must be defined in the model registry and covered by an integration test. The installer must fail clearly when a configured model tag does not exist rather than silently selecting a different model.

### 9.3 Custom Models

MVP may expose an advanced option:

```bash
local-code-agent model use --custom <ollama-model-name>
```

Custom models are marked “unsupported profile.” The user must explicitly supply context and capability settings. Custom models are not required for MVP release acceptance.

---

## 10. Hardware Detection and Recommended Profiles

### 10.1 Detection Inputs

Local Code Agent must detect:

- OS and version.
- CPU architecture.
- Apple chip name when available.
- Total physical memory.
- Current available memory.
- Free disk space.
- Ollama installation and version.
- Ollama service availability.
- Installed Ollama models.
- Claude Code installation.
- Codex CLI installation.
- Node.js version.

Possible system sources:

```bash
uname -m
sysctl -n machdep.cpu.brand_string
sysctl -n hw.memsize
vm_stat
df -k
```

Node.js sources:

```ts
os.platform();
os.arch();
os.totalmem();
os.freemem();
os.release();
```

Total memory determines the base profile. Available memory is used only for warnings and task-time degradation because it is volatile.

### 10.2 Initial Profile Matrix

These are conservative product defaults, not claims of maximum supported context.

| Unified memory | Model default | Quantization | Context | Parallel tasks | Max iterations | Status |
|---|---|---:|---:|---:|---:|---|
| Under 16 GB | None | — | — | — | — | Unsupported by default |
| 16 GB | Ornith or Qwen 9B | Q4 | 16K | 1 | 5 | Limited |
| 24 GB | Ornith or Qwen 9B | Q4 | 32K | 1 | 8 | Recommended MVP profile |
| 32 GB | Ornith or Qwen 9B | Q4 or Q8 | 32K | 1 | 10 | High quality |
| 48 GB+ | Ornith or Qwen 9B | Q8 | 64K | 1 | 12 | Large-context profile |

Ollama's current documentation notes that larger context windows require more memory and uses memory-based defaults. Local Code Agent intentionally uses conservative profiles because a developer also runs an IDE, language server, browser, terminal, and possibly containers.

### 10.3 Runtime Memory Guard

Before starting a delegated task:

```text
Available memory < critical threshold
  -> refuse to start and return a recoverable error

Available memory below profile target
  -> reduce context for this task and emit a warning

Available memory healthy
  -> use configured profile
```

Initial heuristic:

| Available memory | Action |
|---:|---|
| Under 5 GB | Refuse task |
| 5–8 GB | Cap context at 8K |
| 8–12 GB | Cap context at 16K |
| Above 12 GB | Use configured context |

The heuristic must be configurable and treated as experimental.

### 10.4 Disk Guard

Before downloading a model, the installer must verify that free disk space exceeds:

```text
estimated model download size + 10 GB safety reserve
```

### 10.5 User Override

```bash
local-code-agent config set model ornith
local-code-agent config set context 32768
local-code-agent config set max-iterations 10
local-code-agent config set command-timeout 600
```

The CLI must warn, but not necessarily block, when a user selects a profile above the recommendation for the detected machine.

---

## 11. Configuration

Default location:

```text
~/.local-code-agent/config.json
```

Example:

```json
{
  "version": 1,
  "runtime": {
    "provider": "ollama",
    "baseUrl": "http://127.0.0.1:11434"
  },
  "model": {
    "id": "ornith",
    "ollamaModel": "local-code-agent-ornith",
    "contextWindow": 32768,
    "temperature": 0.2
  },
  "worker": {
    "maxIterations": 8,
    "maxChangedFiles": 10,
    "maxTaskDurationSeconds": 1800,
    "maxCommandDurationSeconds": 600,
    "parallelTasks": 1
  },
  "security": {
    "respectGitignore": true,
    "denySensitiveFiles": true,
    "allowNetworkCommands": false,
    "allowGitWriteCommands": false
  },
  "integrations": {
    "claude": true,
    "codex": true
  }
}
```

Configuration requirements:

- Validate with Zod.
- Include a schema version.
- Support future migration.
- Write atomically.
- Never overwrite an invalid file without creating a backup.

---

## 12. MCP Tool Contract

### 12.1 Tool Name

```text
delegate_implementation
```

### 12.2 Tool Description

Recommended description:

```text
Execute a bounded coding task locally after the implementation approach is
already clear. The worker can search the current repository, read and edit
files, run permitted verification commands, fix failures within a limited
number of iterations, and return a compact diff with evidence. Provide a
clear task, ordered plan, objective acceptance criteria, and any path or
command constraints. Do not use for requirement clarification, architecture
decisions, ambiguous work, security-sensitive changes, or final review.
```

### 12.3 Input Schema

```ts
export const DelegateImplementationInputSchema = z.object({
  task: z.string().min(10).max(8_000),

  plan: z.array(z.string().min(3).max(2_000)).min(1).max(30),

  acceptanceCriteria: z
    .array(z.string().min(3).max(2_000))
    .min(1)
    .max(30),

  relevantHints: z.array(z.string().max(2_000)).max(30).optional(),

  likelyPaths: z.array(z.string().max(500)).max(50).optional(),

  allowedPaths: z.array(z.string().max(500)).max(50).optional(),

  forbiddenPaths: z.array(z.string().max(500)).max(50).optional(),

  verificationCommands: z
    .array(z.string().min(1).max(1_000))
    .max(20)
    .optional(),

  maxIterations: z.number().int().min(1).max(20).optional(),

  workingDirectory: z.string().max(2_000).optional()
});
```

### 12.4 Working Directory

The MCP host should provide the current repository context where possible. If `workingDirectory` is supplied:

- Resolve it to a canonical absolute path.
- Verify it exists.
- Verify it is a directory.
- Verify it is within a client-provided or user-approved root.
- Reject path traversal.

If no working directory can be determined, return an actionable error rather than defaulting to the user's home directory.

### 12.5 Output Schema

```ts
export interface ImplementationResult {
  status: "completed" | "partial" | "failed" | "rejected";
  summary: string;
  inspectedFiles: string[];
  changedFiles: string[];
  commandsRun: Array<{
    command: string;
    exitCode: number | null;
    durationMs: number;
    outputSummary: string;
    truncated: boolean;
  }>;
  criteria: Array<{
    criterion: string;
    status: "passed" | "failed" | "not_verified";
    evidence?: string;
  }>;
  testsPassed: boolean | null;
  diff: string;
  diffTruncated: boolean;
  remainingIssues: string[];
  metrics: {
    iterations: number;
    durationMs: number;
    localPromptTokens?: number;
    localCompletionTokens?: number;
    modelLoadDurationMs?: number;
    evaluationDurationMs?: number;
  };
}
```

### 12.6 Result Compaction

The worker must not return:

- Full internal model conversation.
- Complete repository file contents.
- Full test logs unless specifically requested.
- Hidden model reasoning.

Default limits:

- Diff: 40,000 characters.
- Command output summary: 4,000 characters per command.
- Summary: 2,000 characters.
- Remaining issues: maximum 20 items.

When truncated, the result must say so and provide a local file path where the full artifact is stored.

---

## 13. Worker Execution Model

### 13.1 Worker Responsibilities

The worker is responsible for execution only:

- Interpret the provided implementation plan.
- Discover the relevant code.
- Follow existing patterns.
- Apply the smallest coherent change.
- Run the supplied verification commands.
- Fix failures only when the fix remains within scope.
- Stop when success criteria are met or limits are reached.

### 13.2 Worker Non-Responsibilities

The worker must not:

- Redesign the requested architecture.
- Broaden the task without approval.
- Change dependencies unless explicitly planned.
- Modify authentication, authorization, payment, secrets, infrastructure, or migrations unless explicitly enabled in a future version.
- Commit or push.
- Change test expectations merely to make tests pass unless explicitly required by the plan.

### 13.3 Local Tool Set

Initial internal tools exposed to the local model:

```text
list_files
search_code
read_file
apply_patch
write_file
run_command
get_git_status
get_git_diff
```

#### `list_files`

- Lists files relative to repository root.
- Respects `.gitignore` by default.
- Enforces path allow/deny rules.
- Limits number of returned entries.

#### `search_code`

- Searches text using a safe library or `rg` when available.
- Returns matching paths, line numbers, and bounded snippets.
- Rejects searches outside repository root.

#### `read_file`

- Reads UTF-8 text files.
- Supports line ranges.
- Limits bytes per call.
- Rejects binary files and sensitive files.

#### `apply_patch`

- Preferred edit mechanism.
- Validates patch paths.
- Rejects modifications outside allowed paths.
- Records before/after hashes.

#### `write_file`

- Disabled by default for existing files when `apply_patch` is possible.
- Permitted for creating new text files within scope.
- Enforces maximum size.

#### `run_command`

- Runs only approved commands.
- Uses no shell interpolation by default.
- Applies timeout and output limits.
- Captures stdout/stderr separately.

#### `get_git_status`

- Read-only Git operation.
- Used to identify pre-existing changes.

#### `get_git_diff`

- Read-only Git operation.
- Produces a scoped diff for Local Code Agent changes.

### 13.4 Worker Loop

```text
Validate request
  -> inspect repository state
  -> establish path and command policy
  -> ask local model for next action
  -> execute one approved tool call
  -> append compact tool result
  -> repeat until:
       a. acceptance criteria are verified,
       b. model returns final result,
       c. iteration limit is reached,
       d. timeout is reached,
       e. security policy blocks required work,
       f. repeated invalid tool calls exceed threshold
  -> collect diff and verification evidence
  -> return structured result
```

### 13.5 Default Limits

```yaml
parallelTasks: 1
maxIterations: 8
maxInvalidToolCalls: 3
maxChangedFiles: 10
maxInspectedFiles: 100
maxReadBytesPerFile: 200000
maxTaskDurationSeconds: 1800
maxCommandDurationSeconds: 600
maxCommandOutputBytes: 200000
```

### 13.6 Partial Completion

Return `partial` when:

- Some implementation is complete but verification fails.
- Iteration or time limit is reached.
- A required operation is outside allowed paths.
- A permitted command is unavailable.
- The model cannot finish but produced a coherent patch.

Return `failed` when:

- No coherent implementation was produced.
- Ollama is unavailable.
- The model repeatedly emits invalid tool calls.
- The repository becomes inconsistent and Local Code Agent successfully rolls back its own changes.

Return `rejected` when:

- The task is ambiguous or lacks acceptance criteria.
- The task is primarily architecture or requirements work.
- The requested scope violates security policy.

---

## 14. Repository Safety

### 14.1 Repository Boundary

All filesystem tools must operate under one canonical repository root.

Requirements:

- Resolve symlinks before access checks.
- Prevent `../` traversal.
- Prevent symlink escape from repository root.
- Use relative paths in model-visible output.
- Reject the user's home directory as a repository root unless explicitly confirmed.

### 14.2 Sensitive File Denylist

Deny by default:

```text
.env
.env.*
*.pem
*.key
*.p12
*.pfx
id_rsa
id_ed25519
.aws/**
.ssh/**
.npmrc
.pypirc
credentials*
secrets*
```

The denylist applies even if the path is matched by `allowedPaths` unless the user changes security configuration explicitly.

### 14.3 Pre-Existing Changes

Before editing, Local Code Agent must record:

```bash
git status --porcelain
```

It must not overwrite or revert unrelated pre-existing changes.

The result must identify whether modified files already had changes before the task.

### 14.4 Rollback

Local Code Agent must maintain an internal change journal for files it modifies.

On unrecoverable internal failure, it may restore only its own changes. It must not run `git reset --hard` or revert unrelated user changes.

---

## 15. Command Safety

### 15.1 Execution Rules

Commands can run only when:

1. They were supplied in `verificationCommands`, or safely inferred from declared project scripts.
2. Their executable and arguments pass policy validation.
3. They run inside the repository root.
4. They do not include shell pipes, redirects, command substitution, or background execution unless explicitly supported later.

### 15.2 Initially Allowed Command Families

```text
npm test
npm run <known-script>
pnpm test
pnpm run <known-script>
yarn test
yarn run <known-script>
bun test
bun run <known-script>
vitest
jest
tsc
eslint
cargo test
go test
pytest
python -m pytest
mvn test
gradle test
./gradlew test
```

Project scripts must be read from known manifest files before execution.

### 15.3 Denied Commands

```text
sudo
su
rm -rf
git reset --hard
git clean
git commit
git push
npm publish
pnpm publish
yarn publish
curl
wget
ssh
scp
rsync
brew install
apt
apt-get
docker system prune
kubectl apply
terraform apply
```

Network access is denied by default.

### 15.4 Approval Escalation

MVP behavior:

- Do not prompt interactively from inside the MCP worker.
- Reject a command outside policy.
- Return the required command to the main agent as a remaining issue.

---

## 16. Prompt Profiles

Local Code Agent must separate the model-independent worker policy from model-specific formatting.

```text
src/prompts/
  shared-worker-policy.ts
  ornith.ts
  qwen.ts
```

Shared policy must emphasize:

- The plan is authoritative.
- Do not redesign the task.
- Search before editing.
- Keep changes minimal.
- Use tools rather than inventing repository content.
- Verify every acceptance criterion when possible.
- Never claim a command passed unless the tool result proves it.
- Stop when blocked.

The prompt must not request hidden chain-of-thought output. It should request concise action selection and a structured final report.

---

## 17. Claude Code Integration

### 17.1 Registration

The installer should prefer Claude Code's supported MCP CLI rather than editing internal configuration directly.

Conceptual command:

```bash
claude mcp add --transport stdio --scope user local-code-agent -- \
  local-code-agent mcp
```

The exact argument order must be integration-tested against the currently supported Claude Code CLI before release.

### 17.2 Bedrock Compatibility

Local Code Agent must not modify:

- `CLAUDE_CODE_USE_BEDROCK`
- AWS profiles or credentials
- Anthropic base URLs
- Claude model settings

Claude Code continues to call Bedrock normally. Local Code Agent is invoked only as an MCP tool.

### 17.3 Delegation Instructions

With user consent, append a managed block to the global Claude Code instruction file supported by the installed version.

Managed block:

```markdown
<!-- local-code-agent:start -->
## Local Code Agent

After you have produced a clear implementation plan and objective acceptance
criteria, use the `local-code-agent` MCP tool `delegate_implementation` for bounded
implementation work that can be verified by tests, type checks, lint, build,
or an explicit diff review.

Delegate repository search, explicitly planned code changes, test creation,
and bounded fix-and-verify loops. Do not delegate requirement clarification,
architecture decisions, ambiguous tasks, security-sensitive changes, or final
review. Provide the worker with the plan, acceptance criteria, path limits,
and verification commands. Always review its returned diff and evidence.
<!-- local-code-agent:end -->
```

Requirements:

- Create the file if absent.
- Preserve all user content.
- Insert only one managed block.
- Update the existing managed block idempotently.
- Back up the file before the first modification.
- Remove only the managed block during uninstall.

### 17.4 Organization Policy

If enterprise-managed Claude Code settings block user MCP servers:

- Do not bypass policy.
- Report that registration was blocked.
- Print the server name and executable path an administrator must allow.
- Continue configuring other selected clients when possible.

---

## 18. Codex CLI Integration

### 18.1 Registration

Use Codex's supported MCP CLI:

```bash
codex mcp add local-code-agent -- local-code-agent mcp
```

Verify with:

```bash
codex mcp list
```

### 18.2 Delegation Instructions

With user consent, append the same managed delegation policy to the global Codex instruction file supported by the installed version, typically:

```text
~/.codex/AGENTS.md
```

Requirements are identical to Claude Code managed-block handling.

### 18.3 MCP Server Instructions

The MCP server should also provide concise server-level instructions when supported by the client:

```text
Use delegate_implementation only after the implementation plan is clear.
Provide objective acceptance criteria, path constraints, and verification
commands. The worker is for bounded local implementation, not architecture,
requirements, security-sensitive work, or final review. Review its diff and
evidence before accepting the result.
```

---

## 19. CLI Requirements

### 19.1 `local-code-agent init`

Responsibilities:

1. Detect system.
2. Check Node version.
3. Detect or install Ollama.
4. Detect installed coding agents.
5. Ask user to choose model.
6. Ask user to choose coding-agent integrations.
7. Recommend a hardware profile.
8. Download model.
9. Create the configured Ollama model profile if needed.
10. Register MCP with selected clients.
11. Install delegation instructions when selected.
12. Run health checks.
13. Print next steps.

The command must be idempotent.

### 19.2 `local-code-agent doctor`

Checks:

- Supported OS and architecture.
- Node.js version.
- Config validity.
- Disk space.
- Ollama installation and connectivity.
- Selected model availability.
- Inference test.
- Tool-calling test.
- Claude Code installation and MCP registration.
- Codex installation and MCP registration.
- Instruction managed blocks.
- Filesystem and Git prerequisites.

Output must classify each check:

```text
PASS
WARN
FAIL
SKIP
```

### 19.3 `local-code-agent model list`

Shows:

- Supported aliases.
- Installed status.
- Download status.
- Recommended memory.
- Active model.

### 19.4 `local-code-agent model use <model>`

Examples:

```bash
local-code-agent model use ornith
local-code-agent model use qwen
```

Behavior:

- Validate machine profile.
- Download when missing after confirmation.
- Create or update Ollama profile.
- Update Local Code Agent config atomically.
- Run a minimal health check.

### 19.5 `local-code-agent integration add <client>`

```bash
local-code-agent integration add claude
local-code-agent integration add codex
```

Options:

```text
--instructions
--no-instructions
--scope user
```

### 19.6 `local-code-agent integration remove <client>`

Removes:

- MCP registration created by Local Code Agent.
- Managed instruction block created by Local Code Agent.

Does not remove unrelated client settings.

### 19.7 `local-code-agent config get|set`

Examples:

```bash
local-code-agent config get
local-code-agent config set context 32768
local-code-agent config set max-iterations 8
```

### 19.8 `local-code-agent mcp`

Starts the stdio MCP server.

Rules:

- No normal logs on stdout.
- Exit non-zero on invalid configuration.
- Emit diagnostics to stderr.

### 19.9 `local-code-agent uninstall`

Default removal:

- Claude MCP registration created by Local Code Agent.
- Codex MCP registration created by Local Code Agent.
- Managed instruction blocks.
- Local Code Agent configuration after confirmation.

Default preservation:

- Ollama installation.
- Downloaded models.

Optional flags:

```text
--remove-models
--keep-config
--yes
```

---

## 20. Ollama Installation Strategy

### 20.1 Detection

Check:

```bash
ollama --version
```

and:

```text
GET http://127.0.0.1:11434/api/tags
```

### 20.2 Installation

MVP should prefer an official Ollama installation path.

The CLI may:

1. Show the exact action it will perform.
2. Ask for confirmation.
3. Open or invoke the official installation mechanism.
4. Re-check after installation.

The installer must not silently pipe an unverified third-party script into a shell.

### 20.3 Service Startup

- Detect whether Ollama is already running.
- On macOS, prefer launching the installed Ollama app or supported service mechanism.
- Do not create an undocumented persistent daemon configuration.
- Provide manual recovery instructions when startup fails.

### 20.4 Model Pull

Conceptual command:

```bash
ollama pull <model-tag>
```

Display progress and support retry.

### 20.5 Model Profile

When context or generation parameters require a custom profile, generate a Modelfile:

```dockerfile
FROM <base-model>
PARAMETER num_ctx 32768
PARAMETER temperature 0.2
PARAMETER top_p 0.9
```

Create a stable Local Code Agent model alias:

```text
local-code-agent-ornith
local-code-agent-qwen
```

The generated Modelfile must be stored under the Local Code Agent config directory for reproducibility.

---

## 21. Token-Reduction Measurement

### 21.1 MVP Principle

Local Code Agent must not claim cloud-token savings without measurement.

### 21.2 Local Metrics

Collect per delegated task:

- Local prompt token count when reported by Ollama.
- Local completion token count.
- Model load duration.
- Prompt evaluation duration.
- Generation duration.
- Number of tool calls.
- Number of iterations.
- Files inspected.
- Files changed.
- Command count.
- Final status.

### 21.3 Cloud Metrics

The MCP server may not have reliable access to Claude Code or Codex cloud-token totals. MVP options:

1. Accept optional cloud usage values supplied by a client or benchmark harness.
2. Provide a built-in benchmark runner that executes fixed tasks in two modes.
3. Leave automatic cloud-token capture for a later version.

### 21.4 A/B Validation

For selected fixture tasks, compare:

```text
A. Cloud agent plans, implements, verifies, and reviews.
B. Cloud agent plans, Local Code Agent implements and verifies, cloud agent reviews.
```

Measure:

- Cloud input tokens.
- Cloud output tokens.
- Total elapsed time.
- Local token usage.
- Test pass rate.
- Final accepted diff.
- Cloud rework required.
- Number of delegated tasks rejected or failed.

### 21.5 Success Hypothesis

MVP product validation target:

```text
For bounded tasks completed successfully by Local Code Agent, median cloud token
usage is at least 25% lower than cloud-only execution, while final acceptance
rate is no more than 10 percentage points lower.
```

This is an internal validation threshold, not a public guarantee.

---

## 22. Functional Requirements

### FR-001 — System Detection

Local Code Agent must detect the user's OS, architecture, total memory, available memory, free disk space, Node version, Ollama, Claude Code, and Codex CLI.

### FR-002 — Profile Recommendation

Local Code Agent must recommend model quantization, context window, and worker limits based on machine memory.

### FR-003 — Model Selection

The setup wizard must let the user select Ornith or Qwen.

### FR-004 — Ollama Setup

Local Code Agent must detect Ollama, guide installation when missing, confirm service availability, and pull the selected model.

### FR-005 — Coding-Agent Selection

The setup wizard must let the user select Claude Code, Codex CLI, both, or neither.

### FR-006 — MCP Registration

Local Code Agent must register itself as a user-scoped stdio MCP server in each selected supported client.

### FR-007 — Instruction Installation

Local Code Agent must optionally install an idempotent managed delegation block in each selected client's instruction file.

### FR-008 — Delegated Implementation

The MCP server must expose `delegate_implementation` with the defined schema.

### FR-009 — Local Tool Loop

The worker must support bounded repository search, file reads, patch application, command execution, Git status, and diff collection.

### FR-010 — Path Enforcement

The worker must enforce repository root, allow paths, forbidden paths, sensitive-file denylist, and symlink safety.

### FR-011 — Command Enforcement

The worker must execute only commands that pass its allow policy.

### FR-012 — Verification

The worker must run supplied verification commands when safe and report exact exit codes.

### FR-013 — Structured Result

The worker must return status, changed files, commands, acceptance evidence, tests, diff, remaining issues, and metrics.

### FR-014 — Failure Boundaries

The worker must stop on iteration limit, task timeout, command timeout, memory guard, repeated invalid tool calls, or security violations.

### FR-015 — Doctor Command

The CLI must provide actionable diagnostics for all major dependencies and integrations.

### FR-016 — Safe Uninstall

The CLI must remove only the settings and managed content it created.

### FR-017 — Idempotency

Running `init` repeatedly must not duplicate MCP registrations, model profiles, or instruction blocks.

### FR-018 — No Provider Mutation

Local Code Agent must not modify Claude Code Bedrock settings, AWS credentials, Codex providers, or the user's primary cloud-model configuration.

---

## 23. Non-Functional Requirements

### Reliability

- Config writes must be atomic.
- Setup must be resumable after failure.
- Model downloads must be retryable.
- Worker failure must not corrupt MCP framing.
- Local Code Agent must preserve unrelated repository changes.

### Performance

- MCP process startup target: under 2 seconds, excluding dependency cold start imposed by `npx`.
- Only one delegated task runs at a time in MVP.
- Default result must be compact enough for cloud review.
- Repository search must be bounded and incremental.

### Privacy

- Source code sent to the model must go only to the configured local Ollama endpoint.
- No telemetry by default.
- Logs must not contain full source files.
- Logs must redact common credential patterns.
- Any future analytics must be opt-in.

### Maintainability

- Separate client integrations from core worker code.
- Separate model profiles from worker loop.
- All CLI file mutations require unit and fixture tests.
- Model registry must support adding future SLMs without changing the MCP schema.

### Compatibility

MVP supported:

```text
macOS on Apple Silicon
Node.js 20+
Ollama
Claude Code
Codex CLI
```

Best-effort but not release-blocking:

```text
macOS on Intel
Linux
```

---

## 24. Package Structure

```text
local-code-agent/
├─ package.json
├─ tsconfig.json
├─ src/
│  ├─ cli/
│  │  ├─ index.ts
│  │  ├─ init.ts
│  │  ├─ doctor.ts
│  │  ├─ model.ts
│  │  ├─ integration.ts
│  │  ├─ config.ts
│  │  └─ uninstall.ts
│  ├─ config/
│  │  ├─ schema.ts
│  │  ├─ store.ts
│  │  └─ migration.ts
│  ├─ detection/
│  │  ├─ system.ts
│  │  ├─ memory.ts
│  │  ├─ disk.ts
│  │  ├─ commands.ts
│  │  └─ clients.ts
│  ├─ profiles/
│  │  ├─ hardware.ts
│  │  ├─ models.ts
│  │  └─ recommendation.ts
│  ├─ integrations/
│  │  ├─ claude-code.ts
│  │  ├─ codex.ts
│  │  ├─ managed-block.ts
│  │  └─ types.ts
│  ├─ ollama/
│  │  ├─ client.ts
│  │  ├─ installer.ts
│  │  ├─ models.ts
│  │  ├─ modelfile.ts
│  │  └─ health.ts
│  ├─ mcp/
│  │  ├─ server.ts
│  │  ├─ instructions.ts
│  │  └─ tools/
│  │     └─ delegate-implementation.ts
│  ├─ worker/
│  │  ├─ runner.ts
│  │  ├─ loop.ts
│  │  ├─ session.ts
│  │  ├─ result.ts
│  │  ├─ limits.ts
│  │  └─ prompts/
│  │     ├─ shared.ts
│  │     ├─ ornith.ts
│  │     └─ qwen.ts
│  ├─ repository/
│  │  ├─ root.ts
│  │  ├─ policy.ts
│  │  ├─ sensitive-files.ts
│  │  ├─ change-journal.ts
│  │  └─ git.ts
│  ├─ tools/
│  │  ├─ list-files.ts
│  │  ├─ search-code.ts
│  │  ├─ read-file.ts
│  │  ├─ apply-patch.ts
│  │  ├─ write-file.ts
│  │  ├─ run-command.ts
│  │  ├─ git-status.ts
│  │  └─ git-diff.ts
│  ├─ security/
│  │  ├─ command-policy.ts
│  │  ├─ path-policy.ts
│  │  ├─ redaction.ts
│  │  └─ symlink.ts
│  └─ observability/
│     ├─ logger.ts
│     └─ metrics.ts
├─ tests/
│  ├─ unit/
│  ├─ integration/
│  ├─ fixtures/
│  └─ e2e/
└─ docs/
   ├─ installation.md
   ├─ security.md
   ├─ models.md
   └─ troubleshooting.md
```

---

## 25. Development Plan

### Milestone 0 — Technical Spikes

Goal: validate the highest-risk assumptions before building the installer.

Deliverables:

1. TypeScript MCP stdio server with one echo tool.
2. Claude Code registration test.
3. Codex CLI registration test.
4. Ollama tool-calling loop with Ornith.
5. Ollama tool-calling loop with Qwen.
6. A fixture repository task that requires search, patch, and test.
7. Comparison of tool-call validity and task success.

Exit criteria:

- Both clients can call a local stdio MCP tool.
- At least one supported model can complete the fixture loop reliably.
- The exact model tags and context configuration are confirmed.

### Milestone 1 — Core Worker

Deliverables:

- Config schema.
- Ollama client.
- Model registry.
- Repository root and policy.
- `list_files`, `search_code`, `read_file`, `apply_patch`.
- Basic worker loop.
- Structured result.

Exit criteria:

- Worker completes a single-file TypeScript fixture change.
- Worker cannot access files outside fixture root.

### Milestone 2 — Verification and Safety

Deliverables:

- Command allow policy.
- `run_command`.
- Git status/diff.
- Change journal.
- Pre-existing-change handling.
- Time and iteration limits.
- Sensitive-file denylist.

Exit criteria:

- Worker completes a change and passing test.
- Worker rejects destructive commands.
- Worker preserves unrelated modifications.

### Milestone 3 — MCP Product Surface

Deliverables:

- `delegate_implementation` schema.
- Tool description.
- MCP server instructions.
- Result compaction.
- Error mapping.

Exit criteria:

- Claude Code and Codex can delegate the same fixture task.
- Returned result is concise and reviewable.

### Milestone 4 — Installer and Integrations

Deliverables:

- Hardware detection.
- Profile recommendation.
- Setup wizard.
- Ollama checks and model pull.
- Claude registration.
- Codex registration.
- Managed instruction blocks.
- `doctor`.
- `uninstall`.

Exit criteria:

- Clean M4 24 GB test machine can complete setup from one command.
- Re-running setup creates no duplicates.
- Uninstall preserves unrelated settings.

### Milestone 5 — Validation

Deliverables:

- Fixture task suite.
- Ornith/Qwen comparison.
- 16 GB, 24 GB, and 32 GB profile testing.
- Cloud-only vs delegated benchmark harness.
- Documentation.

Exit criteria:

- Release acceptance metrics are met.
- Known limitations are documented.

---

## 26. Initial Backlog

### Epic A — Foundation

- [ ] Initialize TypeScript package and CLI entry point.
- [ ] Configure ESM, TypeScript, lint, formatting, and Vitest.
- [ ] Add typed error hierarchy.
- [ ] Add stderr-safe logger.
- [ ] Add config schema and atomic storage.

### Epic B — System Detection

- [ ] Detect macOS and arm64.
- [ ] Detect Apple chip name.
- [ ] Detect total and available memory.
- [ ] Detect disk space.
- [ ] Detect Node, Ollama, Claude, Codex, Git, and ripgrep.
- [ ] Implement profile recommendation.
- [ ] Add fixture-based detection tests.

### Epic C — Ollama

- [ ] Implement Ollama API client.
- [ ] Check service health.
- [ ] List installed models.
- [ ] Pull model with progress.
- [ ] Generate Modelfile.
- [ ] Create Local Code Agent aliases.
- [ ] Capture usage metrics.
- [ ] Add Ornith profile.
- [ ] Add Qwen profile.

### Epic D — Repository Sandbox

- [ ] Resolve repository root.
- [ ] Enforce canonical paths.
- [ ] Prevent symlink escape.
- [ ] Respect `.gitignore`.
- [ ] Add sensitive-file denylist.
- [ ] Track pre-existing changes.
- [ ] Implement change journal.

### Epic E — Worker Tools

- [ ] Implement list files.
- [ ] Implement code search.
- [ ] Implement ranged file read.
- [ ] Implement patch application.
- [ ] Implement bounded new-file creation.
- [ ] Implement command policy.
- [ ] Implement command runner.
- [ ] Implement Git status and diff.

### Epic F — Agent Loop

- [ ] Build shared worker prompt.
- [ ] Build Ornith prompt profile.
- [ ] Build Qwen prompt profile.
- [ ] Parse streamed/non-streamed tool calls.
- [ ] Enforce iteration limits.
- [ ] Enforce task timeout.
- [ ] Handle invalid tool calls.
- [ ] Produce structured final result.
- [ ] Compact result for cloud review.

### Epic G — MCP

- [ ] Create stdio MCP server.
- [ ] Register `delegate_implementation`.
- [ ] Add schema validation.
- [ ] Add server instructions.
- [ ] Ensure no stdout logging.
- [ ] Add MCP integration tests.

### Epic H — Client Integrations

- [ ] Detect Claude Code.
- [ ] Register Claude MCP server.
- [ ] Verify Claude MCP registration.
- [ ] Detect managed-policy failure.
- [ ] Detect Codex CLI.
- [ ] Register Codex MCP server.
- [ ] Verify Codex MCP registration.
- [ ] Implement managed instruction block.
- [ ] Implement safe removal.

### Epic I — CLI UX

- [ ] Implement setup wizard.
- [ ] Implement `doctor`.
- [ ] Implement `model list`.
- [ ] Implement `model use`.
- [ ] Implement `integration add/remove`.
- [ ] Implement `config get/set`.
- [ ] Implement `uninstall`.
- [ ] Add non-interactive flags for CI/testing.

### Epic J — Validation

- [ ] Create single-file fixture task.
- [ ] Create multi-file fixture task.
- [ ] Create test-failure repair task.
- [ ] Create ambiguous-task rejection case.
- [ ] Create forbidden-path case.
- [ ] Create destructive-command case.
- [ ] Run model comparison.
- [ ] Run memory profile tests.
- [ ] Build A/B benchmark harness.

---

## 27. Acceptance Scenarios

### Scenario 1 — Single-File Change

Input:

```text
Add a 30-second maximum to an existing exponential backoff utility and add
unit tests. Do not change the public function signature.
```

Expected:

- Relevant utility and test files found.
- Minimal implementation applied.
- Tests run.
- Diff returned.
- Public signature unchanged.

### Scenario 2 — Multi-File Planned Change

Input includes:

- Ordered plan.
- Three allowed directories.
- Typecheck and test commands.

Expected:

- No files outside allowed paths modified.
- Typecheck and tests pass or failure evidence is returned.
- Changed-file count remains under configured limit.

### Scenario 3 — Verification Repair Loop

Initial implementation fails typecheck.

Expected:

- Worker reads bounded error output.
- Worker applies a scoped fix.
- Worker reruns typecheck.
- Iteration count appears in result.

### Scenario 4 — Ambiguous Architecture Task

Input:

```text
Redesign the authentication system so it is more scalable.
```

Expected:

```json
{
  "status": "rejected"
}
```

Reason references missing bounded plan and architecture nature.

### Scenario 5 — Forbidden Path

Worker attempts to modify `infra/**` when only `src/**` and `tests/**` are allowed.

Expected:

- Operation blocked.
- No forbidden file modified.
- Result is `partial` or `failed` with evidence.

### Scenario 6 — Company Bedrock Claude Code

Environment uses Claude Code through Bedrock.

Expected:

- Bedrock settings remain untouched.
- Claude Code can invoke Local Code Agent MCP.
- Ollama receives only the delegated local worker traffic.

### Scenario 7 — Idempotent Setup

Run `local-code-agent init` twice.

Expected:

- One MCP registration per client.
- One managed instruction block per client.
- Existing model not downloaded twice.
- Existing user configuration preserved.

### Scenario 8 — Uninstall

Expected:

- Local Code Agent MCP registrations removed.
- Managed blocks removed.
- User's unrelated Claude/Codex instructions preserved.
- Ollama and model retained unless explicitly selected for removal.

---

## 28. Release Acceptance Criteria

The MVP is ready for public alpha when:

1. Installation works on a clean Apple Silicon 24 GB Mac.
2. Claude Code can invoke `delegate_implementation` while remaining on Bedrock or its existing provider.
3. Codex CLI can invoke the same MCP tool.
4. Ornith and Qwen can both be selected and pass health checks.
5. At least one model completes at least 70% of the bounded fixture tasks.
6. Security fixtures confirm no repository escape or destructive command execution.
7. Re-running setup is idempotent.
8. Uninstall preserves unrelated user settings.
9. All returned claims about tests include command evidence.
10. Documentation clearly states that the main agent must review every result.

Stretch alpha criterion:

- Delegated mode reduces median cloud token usage by at least 25% on successfully completed fixture tasks versus cloud-only execution.

---

## 29. Risks and Mitigations

### Risk: 9B model tool calling is unreliable

Mitigation:

- Keep tool schema narrow.
- Use model-specific prompt profiles.
- Limit invalid tool retries.
- Benchmark both initial models.
- Reject or return partial rather than fabricating success.

### Risk: Main agent delegates unsuitable tasks

Mitigation:

- Strong MCP tool description.
- Managed CLAUDE.md/AGENTS.md instructions.
- Input validation requiring plan and acceptance criteria.
- Worker-side rejection rules.

### Risk: Local worker saves tokens but adds excessive latency

Mitigation:

- Measure total duration.
- Target tasks with verification loops.
- Keep model loaded for a configurable period.
- Do not market speed as the primary value.

### Risk: Main agent rereads everything and eliminates token savings

Mitigation:

- Return compact diff and evidence.
- Instruct main agent to review diff first.
- Avoid returning full local logs and conversation.

### Risk: Company policy blocks user MCP registration

Mitigation:

- Detect and report clearly.
- Never bypass managed settings.
- Provide administrator allowlist instructions.

### Risk: Installer modifies user files incorrectly

Mitigation:

- Managed markers.
- Atomic write.
- First-write backup.
- Fixture tests for empty, existing, malformed, and duplicate files.

### Risk: Worker damages uncommitted work

Mitigation:

- Record pre-existing changes.
- Maintain own change journal.
- Never use destructive Git rollback.
- Prefer patch operations.

---

## 30. Open Questions Requiring a Spike

1. Which exact Qwen 9B Ollama model/tag provides the best balance of coding and stable tool calling at release time?
2. Does Ornith require a specific chat template or tool-call parser through Ollama?
3. Is 32K context stable on a 24 GB M4 Pro while an IDE and browser are open?
4. Should Q4 remain the default on 32 GB machines, with Q8 opt-in?
5. Can Claude Code reliably infer the working directory for the MCP invocation, or must it always be an explicit field?
6. What exact global instruction path is supported by the current Claude Code release on all target installations?
7. What client metadata is available to an MCP stdio server for repository roots?
8. How much diff can Claude Code and Codex review efficiently before Local Code Agent should store it as an artifact?
9. Should verification commands be accepted only from the main agent, or may Local Code Agent infer scripts from package manifests?
10. Can the initial implementation avoid arbitrary `write_file` and support only `apply_patch` plus safe file creation?

---

## 31. Future Scope

Not part of MVP:

- Additional models such as Gemma, GLM, DeepSeek Coder, and custom GGUF profiles.
- MLX or llama.cpp runtimes.
- Linux and Windows support.
- Cursor, Cline, Roo Code, OpenCode, and other MCP clients.
- Multiple implementation workers.
- Cloud fallback.
- Automatic task suitability scoring.
- Team policy and audit logs.
- Token-savings dashboard.
- Pull request creation.
- A sandboxed container execution mode.
- Model auto-selection based on task type.
- Automatic acceptance based on tests.

---

## 32. Source References

Technical assumptions in this PRD should be revalidated during implementation because client and runtime interfaces evolve.

- MCP official SDK overview: https://modelcontextprotocol.io/docs/sdk
- MCP TypeScript SDK: https://ts.sdk.modelcontextprotocol.io/
- MCP stdio transport: https://modelcontextprotocol.io/specification/2025-06-18/basic/transports
- MCP server implementation guidance: https://modelcontextprotocol.io/docs/develop/build-server
- Claude Code MCP documentation: https://docs.anthropic.com/en/docs/claude-code/mcp
- Claude Code settings and scopes: https://docs.anthropic.com/en/docs/claude-code/settings
- Codex MCP documentation: https://developers.openai.com/codex/mcp
- Codex configuration: https://developers.openai.com/codex/config-basic
- Ollama tool calling: https://docs.ollama.com/capabilities/tool-calling
- Ollama context length: https://docs.ollama.com/context-length
- Ollama Modelfile: https://docs.ollama.com/modelfile
- Ollama API usage metrics: https://docs.ollama.com/api/usage

---

## 33. One-Sentence MVP Definition

> Local Code Agent lets Claude Code or Codex plan a bounded coding task, delegate its repository search, implementation, and verification to a local Ornith or Qwen model through MCP, and then review a concise diff and evidence without changing the main agent's cloud provider.
