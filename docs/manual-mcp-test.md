# Manual MCP Testing Guide

This document describes how to manually test the local-code-agent MCP server with Claude Code.

## Prerequisites

1. Build the project: `npm run build`
2. Ollama running with a supported model loaded (`local-slm-agent init` to configure)
3. A git repository to test against

## 1. Configure Claude Code to Use This MCP Server

Add to your Claude Code MCP configuration (`~/.claude/settings.json` or project `.claude/settings.json`):

```json
{
  "mcpServers": {
    "local-code-agent": {
      "command": "node",
      "args": ["/absolute/path/to/local-code-agent/dist/cli/index.js", "serve"],
      "env": {}
    }
  }
}
```

Restart Claude Code to pick up the new server.

## 2. Verify Tool Discovery

In a new Claude Code conversation, type:

```
/mcp
```

You should see `local-code-agent` listed with two tools:
- `delegate_implementation`
- `get_task_log`

## 3. Delegate a Simple Task

Open a repository with TypeScript source code. Ask Claude:

```
Using the local worker, add a `clamp(value: number, min: number, max: number): number` 
function to src/utils.ts that clamps a number between min and max.

Use delegate_implementation with:
- allowedPaths: ["src/"]
- verificationCommands: ["npx tsc --noEmit"]
```

**Expected behavior:**
- Tool call shows parameters
- Worker runs (may take 30–120 seconds)
- Result shows status, diff, and changedFiles
- Source repository is NOT modified (worker uses an isolated worktree)

## 4. Inspect the Task Log

After a task completes, ask Claude:

```
Use get_task_log to show me the commands that ran during the last task.
```

Or for a specific section:

```
Use get_task_log with section="diff" to show the raw diff.
Use get_task_log with section="timeline" to show the iteration timeline.
```

## 5. Test Invalid Input Handling

Ask Claude to call delegate_implementation with missing fields:

```
Call delegate_implementation with just { "objective": "test" } and no other fields.
```

Expected: JSON response with `status: "failed"`, `reason: "invalid_task"`.

## 6. Test Cancellation

Start a long-running task, then interrupt it:

```
Delegate a task to implement a full REST API client library. 
While it's running, cancel it.
```

In Claude Code, use Escape or Ctrl+C to abort the pending tool call.

Expected: Task returns `status: "cancelled"`, `reason: "cancelled"`.

## 7. Test the Dogfood Script

```bash
# Create a task file
cat > /tmp/test-task.json << 'EOF'
{
  "objective": "Add a multiply function to src/math.ts that multiplies two numbers",
  "acceptanceCriteria": ["multiply(2, 3) returns 6"],
  "allowedPaths": ["src/"],
  "verificationCommands": ["node --test tests/math.test.js"],
  "maxIterations": 5
}
EOF

# Run with real Ollama
node scripts/dogfood.mjs --repo /path/to/your/repo --task /tmp/test-task.json

# Run with fake model (no Ollama required)
node scripts/dogfood.mjs --repo /path/to/your/repo --task /tmp/test-task.json --fake-model
```

## 8. What to Verify

| Scenario | Expected Outcome |
|----------|-----------------|
| Valid task, model succeeds | `status: completed`, diff present |
| Valid task, model fails test | `status: failed`, reason: `verification_failed` |
| Task outside allowedPaths | `status: failed`, reason: `policy_violation` |
| Model calls escalate_task | `status: needs_cloud_agent` |
| Task exceeds maxIterations | `status: timed_out`, reason: `iteration_limit` |
| Ollama not running | `status: failed`, reason: `worker_error` |
| Abort mid-task | `status: cancelled` |
| Second task while first runs | Second returns `status: failed`, reason: `worker_error`, summary contains "busy" |

## 9. Log Files

Task logs are stored in `~/.local-slm-agent/tasks/<repo-name>/`:

- `last-task.log` — human-readable event log for the most recent task
- `last-task.diff` — raw diff from most recent task  
- `<taskId>.json` — full structured task data (events, summary)
- `summaries.jsonl` — append-only summary log for all tasks

Use `get_task_log` to inspect these without leaving Claude Code.
